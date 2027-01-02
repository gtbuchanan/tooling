import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as v from 'valibot';
import { discoverWorkspace } from '#src/core/discovery.js';
import { archivesReady, releaseCrates } from '#src/release/crate-binaries.js';
import { type CratesIoTokenDeps, withCratesIoToken } from '#src/release/crates-io-token.js';
import type { ReleaseDeps } from '#src/release/releases.js';
import { capabilities } from '#src/toolchains/index.js';
import type { BinaryArchive } from '#src/toolchains/rust/binary-archive.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { cargoPackDestination } from '#src/toolchains/rust/commands/pack-cargo.js';
import { interpretCargoMetadata } from '#src/toolchains/rust/metadata.js';

/**
 * Injected side effects for {@link executePublishCrates}: the GitHub-release
 * deps, plus `fetch` and `env` for reading crates.io's index and
 * authenticating to it.
 */
export interface CrateReleaseDeps extends CratesIoTokenDeps, ReleaseDeps {}

/**
 * A workspace member crate cargo may publish to crates.io.
 */
export interface PublishableCrate {
  /**
   * The binary archives it declares, which its release carries.
   */
  readonly archive: BinaryArchive;
  /**
   * The directory holding its `Cargo.toml`, where its `CHANGELOG.md` is read
   * from for the release notes.
   */
  readonly dir: string;
  readonly name: string;
  readonly version: string;
}

/**
 * A workspace member crate whose `publish` list names registries other than
 * crates.io.
 */
export interface RestrictedCrate {
  readonly name: string;
  readonly registries: readonly string[];
}

/**
 * The workspace's member crates, split by whether cargo may publish them to
 * crates.io, and the directory cargo builds them into. A crate declaring
 * `publish = false` is in neither.
 */
export interface CrateSelection {
  readonly publishable: readonly PublishableCrate[];
  /**
   * The crates cargo may not publish to crates.io that ship binary archives,
   * which get a release of their own all the same.
   */
  readonly releaseOnly: readonly PublishableCrate[];
  readonly restricted: readonly RestrictedCrate[];
  readonly targetDirectory: string;
}

// The registry name cargo's `publish` list gives crates.io
const cratesIo = 'crates-io';

const indexUrl = 'https://index.crates.io';

// cargo reports an unrestricted crate's registries as null, read here as undefined
const RegistryListSchema = v.array(v.string());

const RegistriesSchema = v.pipe(
  v.nullable(RegistryListSchema),
  v.transform(registries => registries ?? undefined),
);

const PackageSchema = v.looseObject({
  id: v.string(),
  manifest_path: v.string(),
  name: v.string(),
  publish: RegistriesSchema,
  version: v.string(),
});

type Package = v.InferOutput<typeof PackageSchema>;

const MetadataSchema = v.looseObject({
  packages: v.array(PackageSchema),
  target_directory: v.string(),
  workspace_members: v.array(v.string()),
});

const IndexEntrySchema = v.looseObject({ vers: v.string() });

// The status the index answers for a crate it has never published
const notFound = 404;

// A name this short takes one directory named by its length, and three characters a second
const shortNameLength = 3;

// Each of a longer name's two directories holds this many of its leading characters
const prefixLength = 2;

const shardsOf = (lower: string): readonly string[] => {
  if (lower.length < shortNameLength) {
    return [String(lower.length)];
  }

  return lower.length === shortNameLength
    ? [String(lower.length), lower.slice(0, 1)]
    : [lower.slice(0, prefixLength), lower.slice(prefixLength, prefixLength + prefixLength)];
};

/**
 * The path of a crate's file in crates.io's sparse index, which shards names
 * by their length and leading characters.
 * @see https://doc.rust-lang.org/cargo/reference/registry-index.html#index-files
 */
export const indexPath = (name: string): string => {
  const lower = name.toLowerCase();

  return [...shardsOf(lower), lower].join('/');
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/*
 * cargo reports `publish = false` as an empty list and a registry
 * restriction as the list itself, so crates.io takes a crate only where the
 * list is absent or names it.
 */
const isCratesIoAllowed = (publish: readonly string[] | undefined): boolean =>
  publish?.includes(cratesIo) ?? true;

/*
 * The toolchain reads a crate's binary archive table from the same output,
 * so the release and `pack:cargo:binaries` agree on which crates ship archives.
 * Output it can't read throws rather than reading as no archives, which
 * would release a crate without the binaries it ships.
 */
const archivesOf = (stdout: string): ReadonlyMap<string, BinaryArchive> => {
  const metadata = interpretCargoMetadata({ code: 0, kind: 'exited', stderr: '', stdout });
  if (metadata.kind === 'failed') {
    throw new Error(metadata.message);
  }

  return new Map(metadata.crates.map(({ archive, name }) => [name, archive]));
};

// A member crate as the channel releases it, its binary archives read from `archives`
const releasableCrate = (archives: ReadonlyMap<string, BinaryArchive>) =>
  ({ manifest_path: manifestPath, name, version }: Package): PublishableCrate => ({
    archive: archives.get(name) ?? { kind: 'none' },
    dir: path.dirname(manifestPath),
    name,
    version,
  });

/**
 * The member crates in `cargo metadata` output, in cargo's order. Matched by
 * package id, since `packages` can hold crates beyond the workspace's own.
 */
export const readPublishableCrates = (stdout: string): CrateSelection => {
  const result = v.safeParse(MetadataSchema, parseJson(stdout));
  if (!result.success) {
    throw new Error('cargo metadata printed output gtb cannot read');
  }

  const archives = archivesOf(stdout);
  const members = new Set(result.output.workspace_members);
  const memberCrates = result.output.packages.filter(({ id }) => members.has(id));

  const crateOf = releasableCrate(archives);
  const kept = memberCrates.filter(({ publish }) => !isCratesIoAllowed(publish)).map(crateOf);

  return {
    publishable: memberCrates.filter(({ publish }) => isCratesIoAllowed(publish)).map(crateOf),
    releaseOnly: kept.filter(({ archive }) => archive.kind !== 'none'),
    restricted: memberCrates
      .map(({ name, publish: registries = [] }) => ({ name, registries }))
      .filter(({ registries }) => registries.length > 0 && !registries.includes(cratesIo)),
    targetDirectory: result.output.target_directory,
  };
};

const readCrates = async (deps: CrateReleaseDeps): Promise<CrateSelection> => {
  const { exitCode, stderr, stdout } = await deps.execute(
    'cargo',
    ['metadata', '--no-deps', '--format-version', '1', '--locked'],
    { cwd: deps.cwd },
  );
  if (exitCode !== 0) {
    throw new Error(`cargo metadata failed: ${stderr}`);
  }

  return readPublishableCrates(stdout);
};

/*
 * A 404 is a crate crates.io has never seen. Any other failure throws rather
 * than reporting no versions, since "the check failed" must not be read as
 * "nothing is published".
 */
const indexedVersions = async (
  deps: CrateReleaseDeps,
  name: string,
): Promise<ReadonlySet<string>> => {
  const response = await deps.fetch(`${indexUrl}/${indexPath(name)}`);
  if (response.status === notFound) {
    return new Set();
  }
  if (!response.ok) {
    throw new Error(`crates.io index lookup for ${name} failed: ${String(response.status)}`);
  }

  const body = await response.text();
  const lines = body.split('\n').filter(line => line.trim() !== '');

  return new Set(lines.map(line => v.parse(IndexEntrySchema, JSON.parse(line)).vers));
};

/**
 * How a `cargo publish` of the pending crates ended: every crate reached
 * crates.io, or one failed with why.
 */
type PublishResult =
  | { readonly error: Error; readonly kind: 'failed' }
  | { readonly kind: 'published' };

/*
 * cargo checks the index for every crate before uploading any, and refuses
 * a version it finds there with a message naming the crate.
 *
 * @see https://github.com/rust-lang/cargo/blob/master/src/ops/registry/cargo_publish.rs
 */
const indexedPattern = /crate (?<name>[\w\-]+)@\S+ already exists on/v;

/*
 * The sparse index can lag a publish, since a CDN caches it, and then cargo
 * uploads anyway. crates.io refuses the duplicate without naming the crate,
 * so the name comes from the context cargo wraps the refusal in.
 *
 * @see https://github.com/rust-lang/crates.io/blob/main/src/controllers/krate/publish.rs
 */
const uploadedPattern = /failed to publish (?<name>[\w\-]+) v\S+ to registry at/v;

const alreadyUploaded = 'is already uploaded';

const existingName = (stderr: string): string | undefined =>
  indexedPattern.exec(stderr)?.groups?.['name'] ??
  (stderr.includes(alreadyUploaded) ? uploadedPattern.exec(stderr)?.groups?.['name'] : undefined);

const existingCrate = (
  stderr: string,
  crates: readonly PublishableCrate[],
): string | undefined => {
  const name = existingName(stderr);

  return crates.some(crate => crate.name === name) ? name : undefined;
};

/*
 * One cargo run for every crate, which publishes them in dependency order and
 * waits for each to reach the index before publishing its dependents. It
 * skips cargo's verify build, which `pack:cargo` ran on the very archives
 * the run was just checked to build, so the publish fails only on what
 * concerns publishing. It names crates.io as the registry, since cargo refuses one
 * run over crates whose `publish` lists differ. A crate
 * cargo reports as already on crates.io is published, so the run goes again
 * without it; any other failure stops the run, since a crate's dependents
 * can't publish without it.
 */
const publishToCratesIo = async (
  deps: CrateReleaseDeps,
  crates: readonly PublishableCrate[],
  env: NodeJS.ProcessEnv | undefined,
): Promise<PublishResult> => {
  if (crates.length === 0) {
    return { kind: 'published' };
  }

  const { exitCode, stderr } = await deps.execute(
    'cargo',
    [
      'publish',
      '--locked',
      '--no-verify',
      '--registry',
      'crates-io',
      ...crates.map(({ name }) => `--package=${name}`),
    ],
    { cwd: deps.cwd, ...(env !== undefined && { env }) },
  );
  if (exitCode === 0) {
    const names = crates.map(({ name, version }) => `${name}@${version}`);
    deps.logger.info(`published ${names.join(', ')}`);

    return { kind: 'published' };
  }

  const existing = existingCrate(stderr, crates);
  if (existing === undefined) {
    return { error: new Error(`cargo publish failed: ${stderr}`), kind: 'failed' };
  }
  deps.logger.info(`${existing} is already on crates.io — skipping`);

  return publishToCratesIo(deps, crates.filter(({ name }) => name !== existing), env);
};

const readArchive = (file: string): Buffer | undefined => {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
};

/*
 * cargo publishes only an archive it builds itself, so this builds the
 * pending crates' archives as `cargo publish` will, from the same commit and
 * without `--allow-dirty`, and holds each against the one `pack:cargo`
 * verified. cargo builds them byte for byte the same from the same commit,
 * Cargo.lock and toolchain, so a difference means something else changed
 * between the two, and the publish stops before it reaches crates.io.
 */
const archiveMismatch = async (
  deps: CrateReleaseDeps,
  pending: readonly PublishableCrate[],
  targetDirectory: string,
): Promise<Error | undefined> => {
  const { exitCode, stderr } = await deps.execute(
    'cargo',
    [
      'package',
      '--locked',
      '--no-verify',
      '--registry',
      'crates-io',
      ...pending.map(({ name }) => `--package=${name}`),
    ],
    { cwd: deps.cwd },
  );
  if (exitCode !== 0) {
    return new Error(`cargo package failed: ${stderr}`);
  }

  const problemOf = ({ name, version }: PublishableCrate): string | undefined => {
    const archive = `${name}-${version}.crate`;
    const packed = readArchive(path.join(deps.cwd, cargoPackDestination, archive));
    if (packed === undefined) {
      return `pack left no archive for ${name}@${version}`;
    }
    const built = readArchive(path.join(targetDirectory, 'package', archive));

    return built?.equals(packed) === true
      ? undefined
      : `${name}@${version}'s archive differs from the one pack verified`;
  };
  const problems = pending.map(problemOf).filter(problem => problem !== undefined);

  return problems.length === 0 ? undefined : new Error(problems.join('; '));
};

/*
 * Checks the pending crates' archives against `pack`'s first, then
 * authenticates, so a run with nothing to publish needs no credentials and
 * one whose archives changed asks for none. A failed check or a failure to
 * authenticate counts as a failed publish, so the crates crates.io already
 * holds still get their releases.
 */
const publishPending = async (
  deps: CrateReleaseDeps,
  pending: readonly PublishableCrate[],
  targetDirectory: string,
): Promise<PublishResult> => {
  if (pending.length === 0) {
    return { kind: 'published' };
  }

  const mismatch = await archiveMismatch(deps, pending, targetDirectory);
  if (mismatch !== undefined) {
    return { error: mismatch, kind: 'failed' };
  }

  try {
    return await withCratesIoToken(deps, async env => publishToCratesIo(deps, pending, env));
  } catch (error) {
    return {
      error: new Error(`publishing to crates.io failed: ${String(error)}`, { cause: error }),
      kind: 'failed',
    };
  }
};

/*
 * After a failed publish, the crates crates.io already held still get their
 * releases, so a crate that keeps failing doesn't hold back the rest. Both
 * failures surface together.
 */
const releaseAfterFailure = async (
  deps: CrateReleaseDeps,
  indexed: readonly PublishableCrate[],
  error: Error,
): Promise<never> => {
  if (indexed.length > 0) {
    try {
      await releaseCrates(deps, indexed);
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        'crates.io publish and GitHub releases failed',
      );
    }
  }

  throw error;
};

/**
 * Publishes every crate of the root Cargo workspace whose version crates.io
 * lacks, then creates a `<crate>@<version>` GitHub release for each
 * publishable crate, idempotently: a version already on crates.io isn't
 * published again and a tag with a release is skipped, so a re-run resumes
 * where a failed one stopped. The tag takes the crate's name in every
 * repository shape, since a plain `v<version>` would collide with the root
 * npm package's.
 *
 * A pending crate's archive has to match the one `pack:cargo` left in
 * `dist/packages/cargo/`, so `pack` runs first. cargo authenticates as
 * {@link withCratesIoToken} arranges, which it does only when a crate is
 * pending, so a run with nothing to publish needs no credentials. A crate
 * restricted to other registries is logged and skipped, and one missing
 * the binary archives it ships stays off crates.io, which takes no version
 * back, as its release would fail. The version is whatever `Cargo.toml`
 * holds, which `gtb version` bumps.
 */
export const executePublishCrates = async (deps: CrateReleaseDeps): Promise<void> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: deps.cwd });
  if (!discovery.root.capabilities.has(cargoWorkspace)) {
    deps.logger.info('no Cargo workspace to publish');

    return;
  }

  const { publishable: crates, releaseOnly, restricted, targetDirectory } =
    await readCrates(deps);
  for (const { name, registries } of restricted) {
    deps.logger.info(`${name} publishes only to ${registries.join(', ')} — skipping crates.io`);
  }
  if (crates.length === 0 && releaseOnly.length === 0) {
    deps.logger.info('no publishable crates');

    return;
  }

  const indexed = await Promise.all(crates.map(crate => indexedVersions(deps, crate.name)));
  const isIndexed = (crate: PublishableCrate, index: number): boolean =>
    indexed[index]?.has(crate.version) === true;
  const pending = crates.filter((crate, index) => !isIndexed(crate, index));
  const publishable = archivesReady(deps.cwd, pending);
  const blocked = pending.filter(crate => !publishable.includes(crate));
  const result = await publishPending(deps, publishable, targetDirectory);
  if (result.kind === 'failed') {
    await releaseAfterFailure(
      deps,
      [...crates.filter(isIndexed), ...blocked, ...releaseOnly],
      result.error,
    );
  }
  await releaseCrates(deps, [...crates, ...releaseOnly]);
};

import { spawnSync } from 'cross-spawn';
import * as v from 'valibot';
import type { Probe, ProbeSource } from '#src/core/probe.js';
import { resolveExitCode } from '#src/core/process.js';
import { localeComparer } from '#src/core/sort.js';
import {
  type BinaryArchive,
  BinaryArchiveSchema,
  binaryArchiveOf,
} from '#src/toolchains/rust/binary-archive.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';

/**
 * What `cargo metadata` reported about the root's Cargo workspace.
 *
 * - `absent`: the root holds no Cargo workspace, so cargo never ran.
 * - `failed`: cargo couldn't run or refused the workspace, with why.
 * - `resolved`: the workspace's member crates, sorted by name, and the
 *   directory cargo builds them into.
 */
export type CargoMetadata =
  | { readonly kind: 'absent' }
  | { readonly kind: 'failed'; readonly message: string }
  | {
    readonly crates: readonly Crate[];
    readonly kind: 'resolved';
    readonly targetDirectory: string;
  };

/**
 * One member crate of a Cargo workspace.
 */
export interface Crate {
  readonly archive: BinaryArchive;
  /**
   * The names of its binary targets, sorted, each the file name cargo
   * writes the binary under, less any `.exe`.
   */
  readonly binaries: readonly string[];
  /**
   * Whether cargo may publish it to crates.io: false where it declares
   * `publish = false` or a `publish` list leaving crates.io out.
   */
  readonly isCratesIoPublishable: boolean;
  readonly name: string;
  readonly version: string;
}

/**
 * How a `cargo metadata` run ended: never started, or exited with a code.
 */
export type CargoRun =
  | { readonly kind: 'unspawned'; readonly message: string }
  | {
    readonly code: number;
    readonly kind: 'exited';
    readonly stderr: string;
    readonly stdout: string;
  };

const StringsSchema = v.array(v.string());

const TargetSchema = v.looseObject({ kind: StringsSchema, name: v.string() });

// The registry name a `publish` list gives crates.io
const cratesIo = 'crates-io';

// cargo reports `publish = false` as an empty list and an unrestricted crate as null
const PackageSchema = v.looseObject({
  id: v.string(),
  manifest_path: v.string(),
  metadata: v.nullable(v.unknown()),
  name: v.string(),
  publish: v.nullable(StringsSchema),
  targets: v.array(TargetSchema),
  version: v.string(),
});

const MetadataOutputSchema = v.looseObject({
  packages: v.array(PackageSchema),
  target_directory: v.string(),
  workspace_members: StringsSchema,
});

type Package = v.InferOutput<typeof PackageSchema>;

// A target is a binary where cargo gives it the `bin` kind; libraries, tests and examples aren't
const binariesOf = ({ targets }: Package): readonly string[] =>
  targets
    .filter(({ kind }) => kind.includes('bin'))
    .map(target => target.name)
    .toSorted(localeComparer);

const crateOf = (pkg: Package): Crate => {
  const binaries = binariesOf(pkg);

  return {
    archive: binaryArchiveOf(
      { manifestPath: pkg.manifest_path, metadata: pkg.metadata, name: pkg.name },
      binaries,
    ),
    binaries,
    isCratesIoPublishable: pkg.publish?.includes(cratesIo) ?? true,
    name: pkg.name,
    version: pkg.version,
  };
};

// What a cargo run can report, which it never does as absent
type CargoRead = Exclude<CargoMetadata, { kind: 'absent' }>;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const unreadable: CargoRead = {
  kind: 'failed',
  message: 'cargo metadata printed output gtb cannot read',
};

/*
 * Matched by package id, since `packages` can hold crates beyond the
 * workspace's own. The crates are sorted by name so the overrides they feed
 * don't churn with cargo's order.
 */
const readCrates = (stdout: string): CargoRead => {
  const result = v.safeParse(MetadataOutputSchema, parseJson(stdout));
  if (!result.success) {
    return unreadable;
  }

  const { packages, target_directory: targetDirectory, workspace_members: ids } = result.output;
  const members = new Set(ids);
  const crates = packages
    .filter(({ id }) => members.has(id))
    .map(crateOf)
    .toSorted((left, right) => localeComparer(left.name, right.name));

  return { crates, kind: 'resolved', targetDirectory };
};

/**
 * What a `cargo metadata` run says about the workspace.
 */
export const interpretCargoMetadata = (run: CargoRun): CargoRead => {
  if (run.kind === 'unspawned') {
    return { kind: 'failed', message: `cargo metadata could not run: ${run.message}` };
  }

  return run.code === 0
    ? readCrates(run.stdout)
    : { kind: 'failed', message: `cargo metadata failed: ${run.stderr.trim()}` };
};

/*
 * The flags turbo reads the workspace with: --no-deps lists the members
 * alone without resolving dependencies or touching the network, and
 * --locked keeps cargo from writing a lockfile.
 */
const runCargoMetadata = (dir: string): CargoRun => {
  const result = spawnSync(
    'cargo',
    ['metadata', '--no-deps', '--format-version', '1', '--locked'],
    { cwd: dir, encoding: 'utf8' },
  );

  if (result.error !== undefined) {
    return { kind: 'unspawned', message: result.error.message };
  }

  return {
    code: resolveExitCode(result.status ?? undefined, result.signal ?? undefined),
    kind: 'exited',
    stderr: result.stderr,
    stdout: result.stdout,
  };
};

/**
 * What `cargo metadata` reports about the Cargo workspace at `dir`.
 */
export const readCargoMetadata = (dir: string): CargoMetadata =>
  interpretCargoMetadata(runCargoMetadata(dir));

const collectCargoMetadata = ({ capabilities, dir }: ProbeSource): CargoMetadata =>
  (capabilities.has(cargoWorkspace) ? readCargoMetadata(dir) : { kind: 'absent' });

const CrateSchema = v.object({
  archive: BinaryArchiveSchema,
  binaries: StringsSchema,
  isCratesIoPublishable: v.boolean(),
  name: v.string(),
  version: v.string(),
});

const CargoMetadataSchema = v.variant('kind', [
  v.object({ kind: v.literal('absent') }),
  v.object({ kind: v.literal('failed'), message: v.string() }),
  v.object({
    crates: v.array(CrateSchema),
    kind: v.literal('resolved'),
    targetDirectory: v.string(),
  }),
]);

/**
 * The root Cargo workspace's member crates, as turbo reads them: from
 * `cargo metadata`, which applies Cargo's own `members` and `exclude` rules.
 * Collected only where the root holds a Cargo workspace, so a repository
 * without one never needs cargo.
 */
export const cargoMetadata: Probe<CargoMetadata> = {
  collect: collectCargoMetadata,
  name: 'cargoMetadata',
  schema: CargoMetadataSchema,
};

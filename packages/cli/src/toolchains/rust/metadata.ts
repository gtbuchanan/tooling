import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import * as v from 'valibot';
import type { Probe, ProbeSource } from '#src/core/probe.js';
import { resolveExitCode } from '#src/core/process.js';
import { localeComparer } from '#src/core/sort.js';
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
 * A file a crate's binary archive carries beside its binaries.
 */
export interface IncludedFile {
  /**
   * Its path in the archive: the path the crate lists, relative to the crate.
   */
  readonly name: string;
  readonly source: string;
}

/**
 * What a crate's `[package.metadata.gtb.binaries]` table asks for.
 *
 * - `none`: the crate declares no table, so it ships no binary archives.
 * - `archived`: the binaries to archive, sorted, and the files to put
 *   beside them.
 * - `invalid`: a table gtb can't follow, with why.
 */
export type BinaryArchive =
  | { readonly kind: 'none' }
  | {
    readonly bins: readonly string[];
    readonly include: readonly IncludedFile[];
    readonly kind: 'archived';
  }
  | { readonly kind: 'invalid'; readonly message: string };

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

// gtb's table among the crate's metadata, which other tools share
const OptInSchema = v.object({
  gtb: v.object({ binaries: v.unknown() }),
});

const BinariesTableSchema = v.object({
  bins: v.optional(StringsSchema),
  include: v.optional(StringsSchema),
});

const isInside = (relative: string): boolean => {
  const normalized = path.posix.normalize(relative);

  return !path.isAbsolute(relative) && normalized !== '..' && !normalized.startsWith('../');
};

/*
 * A backslash or drive colon, which Windows alone reads as a separator or a
 * drive: `..\x` would pass the POSIX check below and leave the crate there
 */
const windowsPathPattern = /[:\\]/v;

/*
 * An included file stays inside the crate, since it is checked in beside
 * the crate's sources and its archive path is the one the crate lists.
 */
const archivedOf = (
  { manifest_path: manifestPath, name }: Package,
  binaries: readonly string[],
  table: v.InferOutput<typeof BinariesTableSchema>,
): BinaryArchive => {
  const bins = table.bins?.toSorted(localeComparer) ?? binaries;
  const unknown = bins.find(bin => !binaries.includes(bin));
  if (unknown !== undefined) {
    return {
      kind: 'invalid',
      message: `${name}: binaries names ${unknown}, which is no [[bin]] target`,
    };
  }
  if (bins.length === 0) {
    return { kind: 'invalid', message: `${name}: binaries has no [[bin]] target to archive` };
  }

  const include = table.include ?? [];
  const foreign = include.find(file => windowsPathPattern.test(file));
  if (foreign !== undefined) {
    return {
      kind: 'invalid',
      message: `${name}: binaries includes ${foreign}, which takes / separators and no drive`,
    };
  }

  const outside = include.find(file => !isInside(file));
  if (outside !== undefined) {
    return {
      kind: 'invalid',
      message: `${name}: binaries includes ${outside}, outside the crate`,
    };
  }

  const dir = path.dirname(manifestPath);

  return {
    bins,
    include: include.map(file => ({ name: file, source: path.join(dir, file) })),
    kind: 'archived',
  };
};

// A crate opts in with `[package.metadata.gtb.binaries]`, apart from its `publish` setting
const archiveOf = (pkg: Package, binaries: readonly string[]): BinaryArchive => {
  const optIn = v.safeParse(OptInSchema, pkg.metadata);
  if (!optIn.success) {
    return { kind: 'none' };
  }

  const table = v.safeParse(BinariesTableSchema, optIn.output.gtb.binaries);

  return table.success
    ? archivedOf(pkg, binaries, table.output)
    : {
        kind: 'invalid',
        message: `${pkg.name}: [package.metadata.gtb.binaries] takes bins and include ` +
          'as lists of strings',
      };
};

// A target is a binary where cargo gives it the `bin` kind; libraries, tests and examples aren't
const binariesOf = ({ targets }: Package): readonly string[] =>
  targets
    .filter(({ kind }) => kind.includes('bin'))
    .map(target => target.name)
    .toSorted(localeComparer);

const crateOf = (pkg: Package): Crate => {
  const binaries = binariesOf(pkg);

  return {
    archive: archiveOf(pkg, binaries),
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

const IncludedFileSchema = v.object({ name: v.string(), source: v.string() });

const BinaryArchiveSchema = v.variant('kind', [
  v.object({ kind: v.literal('none') }),
  v.object({
    bins: StringsSchema,
    include: v.array(IncludedFileSchema),
    kind: v.literal('archived'),
  }),
  v.object({ kind: v.literal('invalid'), message: v.string() }),
]);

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

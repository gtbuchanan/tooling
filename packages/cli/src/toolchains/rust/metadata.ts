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
 * - `resolved`: the names of the workspace's member crates, sorted.
 */
export type CargoMetadata =
  | { readonly kind: 'absent' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly crates: readonly string[]; readonly kind: 'resolved' };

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

const PackageSchema = v.looseObject({ id: v.string(), name: v.string() });

const StringsSchema = v.array(v.string());

const MetadataOutputSchema = v.looseObject({
  packages: v.array(PackageSchema),
  workspace_members: StringsSchema,
});

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const unreadable: CargoMetadata = {
  kind: 'failed',
  message: 'cargo metadata printed output gtb cannot read',
};

/*
 * Matched by package id, since `packages` can hold crates beyond the
 * workspace's own. The names are sorted so the overrides they feed don't
 * churn with cargo's order.
 */
const readCrates = (stdout: string): CargoMetadata => {
  const result = v.safeParse(MetadataOutputSchema, parseJson(stdout));
  if (!result.success) {
    return unreadable;
  }

  const members = new Set(result.output.workspace_members);
  const crates = result.output.packages
    .filter(({ id }) => members.has(id))
    .map(({ name }) => name)
    .toSorted(localeComparer);

  return { crates, kind: 'resolved' };
};

/**
 * What a `cargo metadata` run says about the workspace.
 */
export const interpretCargoMetadata = (run: CargoRun): CargoMetadata => {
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

const collectCargoMetadata = ({ capabilities, dir }: ProbeSource): CargoMetadata =>
  (capabilities.has(cargoWorkspace)
    ? interpretCargoMetadata(runCargoMetadata(dir))
    : { kind: 'absent' });

const CargoMetadataSchema = v.variant('kind', [
  v.object({ kind: v.literal('absent') }),
  v.object({ kind: v.literal('failed'), message: v.string() }),
  v.object({ crates: StringsSchema, kind: v.literal('resolved') }),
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

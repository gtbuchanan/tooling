import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import * as v from 'valibot';
import { tarGz, zip } from '#src/core/archive.js';
import { capture } from '#src/core/process.js';
import {
  type BinaryArchive,
  type CargoMetadata,
  type Crate,
  readCargoMetadata,
} from '#src/toolchains/rust/metadata.js';

/**
 * The `gtb task` subcommand a Cargo workspace's own `pack:binaries` runs.
 */
export const packBinariesName = 'pack:binaries';

/**
 * Where `pack:binaries` puts each crate's archives, relative to the
 * workspace root.
 */
export const binariesPackDestination = 'dist/packages/binaries';

/**
 * One file an archive takes from disk.
 */
export interface PlannedEntry {
  readonly isExecutable: boolean;
  /**
   * Its path in the archive, `/`-separated.
   */
  readonly name: string;
  readonly source: string;
}

/**
 * One archive `pack:binaries` writes: a crate's binaries for one target.
 */
export interface BinaryArchivePlan {
  readonly destination: string;
  readonly entries: readonly PlannedEntry[];
  readonly format: 'tar.gz' | 'zip';
}

/**
 * What `pack:binaries` runs: cargo with these arguments, then writes the
 * archives; nothing, where no crate ships binary archives; or nothing,
 * with why, where gtb can't read what to archive.
 */
export type BinaryPackPlan =
  | {
    readonly archives: readonly BinaryArchivePlan[];
    readonly args: readonly string[];
    readonly kind: 'run';
  }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'none' };

const hostPattern = /^host: (?<target>\S+)$/mv;

/**
 * The host target in `rustc -vV` output.
 */
export const hostTargetOf = (output: string): string | undefined =>
  hostPattern.exec(output)?.groups?.['target'];

// Rust names every Windows target with a `windows` component, and only those
const isWindows = (target: string): boolean => target.split('-').includes('windows');

/*
 * The files sit at the archive's root, so an installer or script finds each
 * binary by its own name, without the versioned directory a top-level one
 * would put in front of it; the archive's own name carries the crate,
 * version and target.
 */
const archiveOf = (
  { name, version }: Crate,
  { bins, include }: Archived,
  releaseDir: string,
  target: string,
): BinaryArchivePlan => {
  const base = `${name}-${version}-${target}`;
  const suffix = isWindows(target) ? '.exe' : '';
  const format = isWindows(target) ? 'zip' : 'tar.gz';

  return {
    destination: path.join(binariesPackDestination, `${base}.${format}`),
    entries: [
      ...bins.map(bin => ({
        isExecutable: true,
        name: `${bin}${suffix}`,
        source: path.join(releaseDir, `${bin}${suffix}`),
      })),
      ...include.map(file => ({
        isExecutable: false,
        name: file.name,
        source: file.source,
      })),
    ],
    format,
  };
};

type Archived = Extract<BinaryArchive, { kind: 'archived' }>;

interface ArchivedCrate {
  readonly archive: Archived;
  readonly crate: Crate;
}

const archivedCrateOf = (crate: Crate): ArchivedCrate | undefined =>
  (crate.archive.kind === 'archived' ? { archive: crate.archive, crate } : undefined);

/**
 * How `pack:binaries` archives the workspace cargo reported in `metadata`
 * for `target`.
 * @remarks
 * One cargo run builds every binary a crate archives, as turbo's release
 * `build` does, so the archives hold the binaries a repository installing
 * them takes from that build. Naming each with `--bin` has cargo refuse one
 * whose required features are off, saying which, where building the
 * package alone would skip it. Windows takes a zip and every
 * other target a gzipped tar, which is what each platform extracts
 * without anything installed. Any crate whose archives gtb can't follow
 * fails the whole plan, with every crate's reason.
 */
export const planBinaryPack = (metadata: CargoMetadata, target: string): BinaryPackPlan => {
  if (metadata.kind === 'absent') {
    return { kind: 'failed', message: 'the root holds no Cargo workspace' };
  }
  if (metadata.kind === 'failed') {
    return metadata;
  }

  const problems = metadata.crates
    .map(({ archive }) => archive)
    .filter(archive => archive.kind === 'invalid')
    .map(({ message }) => message);
  if (problems.length > 0) {
    return { kind: 'failed', message: problems.join('; ') };
  }

  const releaseDir = path.join(metadata.targetDirectory, 'release');
  const archived = metadata.crates.map(archivedCrateOf).filter(crate => crate !== undefined);
  if (archived.length === 0) {
    return { kind: 'none' };
  }

  return {
    archives: archived.map(({ archive, crate }) => archiveOf(crate, archive, releaseDir, target)),
    args: [
      'build',
      '--release',
      '--locked',
      '--message-format=json-render-diagnostics',
      ...archived.map(({ crate }) => `--package=${crate.name}`),
      ...archived.flatMap(({ archive }) => archive.bins.map(bin => `--bin=${bin}`)),
    ],
    kind: 'run',
  };
};

/**
 * What `runBinaryPack` reads the workspace from and runs cargo with.
 */
export interface BinaryPackDeps {
  readonly dir: string;
  readonly extra: readonly string[];
  readonly hostTarget: string;
  readonly metadata: CargoMetadata;
  /**
   * Runs cargo with `args` and resolves what it printed to stdout.
   */
  readonly runCargo: (args: readonly string[]) => Promise<string>;
}

const ArtifactSchema = v.object({
  executable: v.string(),
  reason: v.literal('compiler-artifact'),
});

const parseJson = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/**
 * The binaries cargo's JSON messages in `stdout` report it built, wherever
 * it built them.
 */
export const executablesOf = (stdout: string): readonly string[] =>
  stdout
    .split('\n')
    .map(line => v.safeParse(ArtifactSchema, parseJson(line)))
    .filter(result => result.success)
    .map(({ output }) => path.normalize(output.executable));

const unbuiltOf = (
  { name, source }: PlannedEntry,
  executables: readonly string[],
): string | undefined => {
  if (executables.includes(path.normalize(source))) {
    return undefined;
  }

  const elsewhere = executables.find(executable => path.basename(executable) === name);

  return elsewhere === undefined
    ? `cargo built no ${name}`
    : `cargo built ${name} into ${path.dirname(elsewhere)} rather than ` +
      `${path.dirname(source)}; pack:binaries builds for the host alone, so set no ` +
      'build.target';
};

/*
 * Each binary has to be one cargo reports building where the plan reads it:
 * a configured build.target builds elsewhere, so the file there could be a
 * stale host build, and an archive is named for the host.
 */
const checkBuilt = (archives: readonly BinaryArchivePlan[], stdout: string): void => {
  const executables = executablesOf(stdout);
  const problems = archives
    .flatMap(({ entries }) => entries)
    .filter(({ isExecutable }) => isExecutable)
    .map(entry => unbuiltOf(entry, executables))
    .filter(problem => problem !== undefined);
  if (problems.length > 0) {
    throw new Error(problems.join('; '));
  }
};

const write = ({ entries, format }: BinaryArchivePlan): Uint8Array => {
  const files = entries.map(({ isExecutable, name, source }) =>
    ({ data: readFileSync(source), isExecutable, name }));

  return format === 'zip' ? zip(files) : tarGz(files);
};

/**
 * Builds the workspace's crates that ship binary archives for release and
 * archives each one's binaries for the host target in
 * `dist/packages/binaries/`.
 * @remarks
 * The destination is emptied first, so a version bump leaves only the
 * current version's archives.
 */
export const runBinaryPack = async (
  { dir, extra, hostTarget, metadata, runCargo }: BinaryPackDeps,
): Promise<void> => {
  const plan = planBinaryPack(metadata, hostTarget);
  if (plan.kind === 'failed') {
    throw new Error(plan.message);
  }
  if (plan.kind === 'none') {
    return;
  }

  checkBuilt(plan.archives, await runCargo([...plan.args, ...extra]));
  const destination = path.join(dir, binariesPackDestination);
  rmSync(destination, { force: true, recursive: true });
  mkdirSync(destination, { recursive: true });
  for (const archive of plan.archives) {
    writeFileSync(path.join(dir, archive.destination), write(archive));
  }
};

/*
 * cargo reads the target it builds for from the same rustc, so the host it
 * reports is the target the release build's binaries run on.
 */
const readHostTarget = async (): Promise<string> => {
  const target = hostTargetOf(await capture('rustc', ['-vV']));
  if (target === undefined) {
    throw new Error('rustc -vV reported no host target');
  }

  return target;
};

/**
 * Builds the crates that ship binary archives for release and archives
 * their binaries for the host target into dist/packages/binaries.
 */
export const packBinaries = defineCommand({
  meta: {
    description: 'Archive the binaries of crates that ship them to dist/packages/binaries',
    name: packBinariesName,
  },
  run: async ({ rawArgs }) => {
    const dir = process.cwd();
    await runBinaryPack({
      dir,
      extra: rawArgs,
      hostTarget: await readHostTarget(),
      metadata: readCargoMetadata(dir),
      runCargo: async args => capture('cargo', args),
    });
  },
});

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { tarGz, zip } from '#src/core/archive.js';
import { type ExecResult, capture, execute } from '#src/core/process.js';
import type { BinaryArchive } from '#src/toolchains/rust/binary-archive.js';
import { checkBuilt } from '#src/toolchains/rust/commands/binary-build-check.js';
import { hostTargetOf } from '#src/toolchains/rust/commands/binary-targets.js';
import {
  type CargoMetadata,
  type Crate,
  readCargoMetadata,
} from '#src/toolchains/rust/metadata.js';

/**
 * The `gtb task` subcommand each of a Cargo workspace's binary archive tasks
 * runs, with the target it archives.
 */
export const packBinariesName = 'pack:cargo:binaries';

/**
 * The turbo task archiving the binaries of a Cargo workspace's crates for
 * `target`.
 */
export const binariesTaskOf = (target: string): string => `pack:cargo:${target}`;

/**
 * Where each binary archive task puts the crates' archives, relative to the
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
 * A command an archive's generated files come from.
 */
export interface PlannedGenerator {
  readonly args: readonly string[];
  readonly artifacts: readonly string[];
  /**
   * The binary the release build made for the host.
   */
  readonly executable: string;
}

/**
 * One archive `pack:cargo:binaries` writes: a crate's binaries for one target.
 */
export interface BinaryArchivePlan {
  readonly destination: string;
  readonly entries: readonly PlannedEntry[];
  readonly format: 'tar.gz' | 'zip';
  readonly generate: readonly PlannedGenerator[];
  /**
   * The directory the generators run in and write their files to.
   */
  readonly scratch: string;
}

/**
 * What `pack:cargo:binaries` runs for one target: cargo with each build's
 * arguments, then writes the archives; nothing, where no crate archives
 * binaries for the target; or nothing, with why, where gtb can't read what
 * to archive or build it here.
 */
export type BinaryPackPlan =
  | {
    readonly archives: readonly BinaryArchivePlan[];
    /**
     * The arguments of each cargo run, in order.
     */
    readonly builds: readonly (readonly string[])[];
    readonly kind: 'run';
  }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'none' };

// Rust names every Windows target with a `windows` component, and only those
const isWindows = (target: string): boolean => target.split('-').includes('windows');

/**
 * The format of `target`'s archives: a zip for Windows and a gzipped tar for
 * every other, which is what each platform extracts without anything
 * installed.
 */
export const archiveFormatOf = (target: string): 'tar.gz' | 'zip' =>
  (isWindows(target) ? 'zip' : 'tar.gz');

// Targets zig has no libc for, which cargo builds with the platform's own linker
const isNativeOnly = (target: string): boolean =>
  (isWindows(target) && target.endsWith('-msvc')) || target.split('-').includes('android');

/*
 * The files sit at the archive's root, so an installer or script finds each
 * binary by its own name, without the versioned directory a top-level one
 * would put in front of it; the archive's own name carries the crate,
 * version and target. cargo puts an explicit `--target`'s build in a
 * directory named for it. Generators run the host build's binaries, in a
 * scratch directory of the target's own, since each target's task can run
 * beside another's.
 */
const archiveOf = (
  { name, version }: Crate,
  { bins, generate, include }: Archived,
  targetDirectory: string,
  { hostTarget, target }: { readonly hostTarget: string; readonly target: string },
): BinaryArchivePlan => {
  const base = `${name}-${version}-${target}`;
  const suffix = isWindows(target) ? '.exe' : '';
  const hostSuffix = isWindows(hostTarget) ? '.exe' : '';
  const format = archiveFormatOf(target);
  const releaseDir = path.join(targetDirectory, target, 'release');
  const scratch = path.join(targetDirectory, 'gtb-generated', target, name);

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
      ...generate.flatMap(({ artifacts }) => artifacts).map(artifact => ({
        isExecutable: false,
        name: artifact,
        source: path.join(scratch, artifact),
      })),
    ],
    format,
    generate: generate.map(({ args, artifacts, bin }) => ({
      args,
      artifacts,
      executable: path.join(targetDirectory, 'release', `${bin}${hostSuffix}`),
    })),
    scratch,
  };
};

const cargoBuildFlags = ['--release', '--locked', '--message-format=json-render-diagnostics'];

type Archived = Extract<BinaryArchive, { kind: 'archived' }>;

interface ArchivedCrate {
  readonly archive: Archived;
  readonly crate: Crate;
}

const archivedCrateOf = (target: string) => (crate: Crate): ArchivedCrate | undefined =>
  (crate.archive.kind === 'archived' && crate.archive.targets.includes(target)
    ? { archive: crate.archive, crate }
    : undefined);

// The host build of the binaries generators run, or none where no crate generates
const generatorBuildOf = (archived: readonly ArchivedCrate[]): readonly (readonly string[])[] => {
  const generating = archived.filter(({ archive }) => archive.generate.length > 0);

  return generating.length === 0
    ? []
    : [[
        'build',
        ...cargoBuildFlags,
        ...generating.map(({ crate }) => `--package=${crate.name}`),
        ...new Set(generating.flatMap(({ archive }) =>
          archive.generate.map(({ bin }) => `--bin=${bin}`))),
      ]];
};

/**
 * How `pack:cargo:binaries` archives the binaries of the crates in
 * `metadata` that declare `target`, on a `hostTarget` machine.
 * @remarks
 * cargo-zigbuild builds every target zig can link, the host's own
 * included, so a target's archive comes from the same build on any machine
 * and a cache shared between machines can key it on the target alone. cargo
 * builds the rest, Windows' MSVC and Android, on a host of that target.
 * Naming each binary with `--bin` has cargo refuse one whose required
 * features are off, saying which, where building the package alone would
 * skip it. Any crate whose archives gtb can't follow fails the whole plan,
 * with every crate's reason.
 */
export const planBinaryPack = (
  metadata: CargoMetadata,
  target: string,
  hostTarget: string,
): BinaryPackPlan => {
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

  const archived = metadata.crates
    .map(archivedCrateOf(target))
    .filter(crate => crate !== undefined);
  if (archived.length === 0) {
    return { kind: 'none' };
  }

  const isNative = isNativeOnly(target);
  if (isNative && target !== hostTarget) {
    return {
      kind: 'failed',
      message: `${target} builds only on a ${target} host, since zig can't link it`,
    };
  }

  return {
    archives: archived.map(({ archive, crate }) =>
      archiveOf(crate, archive, metadata.targetDirectory, { hostTarget, target })),
    builds: [
      ...generatorBuildOf(archived),
      [
        isNative ? 'build' : 'zigbuild',
        ...cargoBuildFlags,
        `--target=${target}`,
        ...archived.map(({ crate }) => `--package=${crate.name}`),
        ...new Set(archived.flatMap(({ archive }) => archive.bins.map(bin => `--bin=${bin}`))),
      ],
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
   * Runs a generator's binary in `cwd` and resolves how it ended, stdout
   * decoded as latin1 and untrimmed, so its bytes survive.
   */
  readonly runBinary: (
    executable: string,
    args: readonly string[],
    cwd: string,
  ) => Promise<ExecResult>;
  /**
   * Runs cargo with `args` and resolves what it printed to stdout.
   */
  readonly runCargo: (args: readonly string[]) => Promise<string>;
  /**
   * The Rust target whose archives this run writes.
   */
  readonly target: string;
}

const commandOf = ({ args, executable }: PlannedGenerator): string =>
  [path.basename(executable, path.extname(executable)), ...args].join(' ');

/*
 * A sole file the command didn't write takes its stdout, since redirecting
 * it would need a shell Windows lacks; a command writing several, or taking
 * an output path, writes them itself into the directory it runs in.
 */
const generate = async (
  generator: PlannedGenerator,
  scratch: string,
  runBinary: BinaryPackDeps['runBinary'],
): Promise<void> => {
  const { args, artifacts, executable } = generator;
  const command = commandOf(generator);
  const { exitCode, stderr, stdout } = await runBinary(executable, args, scratch);
  if (exitCode !== 0) {
    throw new Error(`${command} exited with code ${String(exitCode)}: ${stderr.trim()}`);
  }

  const [only, ...others] = artifacts;
  if (only !== undefined && others.length === 0 && !existsSync(path.join(scratch, only))) {
    writeFileSync(path.join(scratch, only), Buffer.from(stdout, 'latin1'));
  }

  const unwritten = artifacts.find(artifact => !existsSync(path.join(scratch, artifact)));
  if (unwritten !== undefined) {
    throw new Error(`${command} wrote no ${unwritten}`);
  }
};

// Emptied first, so a file an earlier run left there counts for nothing
const generateAll = async (
  { generate: generators, scratch }: BinaryArchivePlan,
  runBinary: BinaryPackDeps['runBinary'],
): Promise<void> => {
  rmSync(scratch, { force: true, recursive: true });
  mkdirSync(scratch, { recursive: true });
  for (const generator of generators) {
    await generate(generator, scratch, runBinary);
  }
};

const write = ({ entries, format }: BinaryArchivePlan): Uint8Array => {
  const files = entries.map(({ isExecutable, name, source }) =>
    ({ data: readFileSync(source), isExecutable, name }));

  return format === 'zip' ? zip(files) : tarGz(files);
};

// Every archive for `target`, whatever crate or version, since this run writes all of them
const archivedFor = (target: string) => (file: string): boolean =>
  file.endsWith(`-${target}.${archiveFormatOf(target)}`);

/**
 * Builds the workspace's crates that declare `target` for release and
 * archives each one's binaries for it in `dist/packages/binaries/`.
 * @remarks
 * The archives an earlier run left for the target go first, so a version
 * bump, or a crate that no longer declares the target, leaves none behind.
 * Other targets' archives stay, since each target's task writes beside them.
 */
export const runBinaryPack = async (
  { dir, extra, hostTarget, metadata, runBinary, runCargo, target }: BinaryPackDeps,
): Promise<void> => {
  const plan = planBinaryPack(metadata, target, hostTarget);
  if (plan.kind === 'failed') {
    throw new Error(plan.message);
  }
  if (plan.kind === 'none') {
    return;
  }

  const outputs = [];
  for (const args of plan.builds) {
    outputs.push(await runCargo([...args, ...extra]));
  }
  checkBuilt(plan.archives, outputs.join('\n'));
  for (const archive of plan.archives) {
    await generateAll(archive, runBinary);
  }
  const destination = path.join(dir, binariesPackDestination);
  mkdirSync(destination, { recursive: true });
  const stale = readdirSync(destination).filter(archivedFor(target));
  for (const file of stale) {
    rmSync(path.join(destination, file), { force: true });
  }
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
 * Builds the crates that declare a target for release and archives their
 * binaries for it into dist/packages/binaries.
 */
export const packBinaries = defineCommand({
  args: {
    target: {
      description: 'The Rust target to archive the binaries for',
      required: true,
      type: 'string',
    },
  },
  meta: {
    description: 'Archive the binaries of crates that ship them for a target to ' +
      'dist/packages/binaries',
    name: packBinariesName,
  },
  run: async ({ args }) => {
    const dir = process.cwd();
    await runBinaryPack({
      dir,
      extra: args._,
      hostTarget: await readHostTarget(),
      metadata: readCargoMetadata(dir),
      runBinary: async (executable, binaryArgs, cwd) =>
        execute(executable, binaryArgs, { cwd, encoding: 'latin1', trim: false }),
      runCargo: async cargoArgs => capture('cargo', cargoArgs),
      target: args.target,
    });
  },
});

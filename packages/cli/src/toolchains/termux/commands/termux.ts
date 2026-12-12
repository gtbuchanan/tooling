import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { detect } from 'package-manager-detector';
import { rootNames } from '#src/core/command-names.js';
import {
  CommandFailedError,
  type ExecResult,
  type PipeEnd,
  type PipeOptions,
  type RunOptions,
  capture,
  execute,
  pipe,
  run,
} from '#src/core/process.js';
import { localeComparer } from '#src/core/sort.js';
import { containerOutputsDir } from '#src/toolchains/termux/container-script.js';
import {
  type DeclaredPackageManager,
  type OutputsPlan,
  type SetupPlan,
  forwardedVariables,
  imageTag,
  planContainerRun,
  planPackages,
  planPnpm,
  treeFiles,
} from '#src/toolchains/termux/container.js';
import {
  dpkgFormat,
  missingPackages,
  nativeCommands,
  nativeScript,
  packageFor,
} from '#src/toolchains/termux/native.js';

/**
 * What `gtb termux run` was asked to do.
 */
export interface RunArgs {
  readonly command: readonly string[];
  /**
   * Paths, relative to the repository root and globs allowed, to copy back
   * from the container once the command ends.
   */
  readonly outputs: readonly string[];
  /**
   * Packages to install beyond the ones gtb decides on.
   */
  readonly packages: readonly string[];
  /**
   * Where the command runs: `auto` runs it natively on a Termux device and in
   * a container anywhere else, and `docker` always uses a container.
   */
  readonly runtime: 'auto' | 'docker';
  readonly setup: SetupPlan;
}

/*
 * Everything but the command, as the flags accumulate.
 */
type Flags = Omit<RunArgs, 'command'>;

const noFlags: Flags = { outputs: [], packages: [], runtime: 'auto', setup: { kind: 'none' } };

/**
 * Parses the arguments after `run`: gtb's own flags, then `--`, then the
 * command, whose flags never reach gtb. With no flags, `--` is optional.
 */
export const parseRunArgs = (rawArgs: readonly string[]): RunArgs =>
  rawArgs[0]?.startsWith('-') === true
    ? parseFlags(rawArgs, noFlags)
    : withCommand(rawArgs, noFlags);

const usage = 'gtb termux run [--docker] [--output <path>]... [--package <name>]... ' +
  '[--setup <script>] -- <command>';

const withCommand = (command: readonly string[], flags: Flags): RunArgs => {
  if (command.length === 0) {
    throw new Error(`gtb termux run needs a command: ${usage}`);
  }

  return { command, ...flags };
};

/*
 * How each flag that takes a value adds it to the flags so far.
 */
const flagAppliers: Readonly<Record<string, (flags: Flags, value: string) => Flags>> = {
  '--output': (flags, value) => ({ ...flags, outputs: [...flags.outputs, value] }),
  '--package': (flags, value) => ({ ...flags, packages: [...flags.packages, value] }),
  '--setup': (flags, value) => {
    if (flags.setup.kind === 'script') {
      throw new Error(`gtb termux run: --setup takes one script: ${usage}`);
    }

    return { ...flags, setup: { kind: 'script', path: value } };
  },
};

const parseFlags = (args: readonly string[], flags: Flags): RunArgs => {
  const [flag, value, ...rest] = args;
  if (flag === '--') {
    return withCommand(args.slice(1), flags);
  }
  if (flag === '--docker') {
    return parseFlags(args.slice(1), { ...flags, runtime: 'docker' });
  }
  const apply = flag === undefined ? undefined : flagAppliers[flag];
  if (apply !== undefined) {
    if (value === undefined || value.startsWith('-')) {
      throw new Error(`gtb termux run: ${String(flag)} needs a value: ${usage}`);
    }

    return parseFlags(rest, apply(flags, value));
  }
  if (flag?.startsWith('-') === true) {
    throw new Error(`gtb termux run: unknown flag ${flag}: ${usage}`);
  }

  throw new Error(`gtb termux run needs -- before the command: ${usage}`);
};

/**
 * Side-effecting I/O the runner depends on, injected so the orchestration is
 * testable without Docker, git or tar.
 */
export interface TermuxRunDeps {
  readonly capture: (command: string, args: readonly string[]) => Promise<string>;
  /**
   * A name for a container that has to outlive its command, unique so
   * concurrent runs on one daemon don't collide.
   */
  readonly containerName: () => string;
  readonly detect: (dir: string) => Promise<DeclaredPackageManager | undefined>;
  /**
   * The host's environment, which docker also reads forwarded values from.
   */
  readonly env: NodeJS.ProcessEnv;
  readonly execute: (command: string, args: readonly string[]) => Promise<ExecResult>;
  readonly exists: (file: string) => boolean;
  /**
   * Whether `command` is on PATH.
   */
  readonly hasCommand: (command: string) => Promise<boolean>;
  readonly pipe: (producer: PipeEnd, consumer: PipeEnd, options: PipeOptions) => Promise<void>;
  /**
   * The host's platform. Node on Termux reports `android`.
   */
  readonly platform: NodeJS.Platform;
  readonly run: (command: string, options?: RunOptions) => Promise<void>;
}

/**
 * The package manager the repository at `dir` declares, looking no further
 * up than `dir`, as discovery does.
 */
export const detectDeclared = async (
  dir: string,
): Promise<DeclaredPackageManager | undefined> =>
  (await detect({ cwd: dir, stopDir: dir })) ?? undefined;

const defaultDeps: TermuxRunDeps = {
  capture,
  containerName: () => `gtb-termux-${randomUUID()}`,
  detect: detectDeclared,
  env: process.env,
  execute,
  exists: existsSync,
  hasCommand: async (command) => {
    const { exitCode } = await execute('sh', ['-c', 'command -v "$1"', 'sh', command]);

    return exitCode === 0;
  },
  pipe,
  platform: process.platform,
  run,
};

/*
 * A container sources the setup script from the streamed snapshot, so it has
 * to be one of the files listed for it: inside the repository, present, and
 * not ignored. A native run checks the same, so a script that works on a
 * device also works in a container.
 */
const checkSetup = (setup: SetupPlan, files: readonly string[]): void => {
  if (setup.kind === 'script' && !files.includes(path.posix.normalize(setup.path))) {
    throw new Error(
      `gtb termux run: --setup ${setup.path} is not a tracked or unignored file in the repository`,
    );
  }
};

/*
 * Runs the container, resolving the command's exit code. Any other failure
 * rejects.
 */
const runContainer = async (
  deps: TermuxRunDeps,
  root: string,
  dockerArgs: readonly string[],
  files: readonly string[],
): Promise<number> => {
  try {
    await deps.pipe(
      { args: ['-c', '-f', '-', '-C', root, '--null', '-T', '-'], command: 'tar' },
      { args: dockerArgs, command: 'docker' },
      { input: files.join('\0') },
    );
  } catch (error) {
    if (error instanceof CommandFailedError && error.command === 'docker') {
      return error.exitCode;
    }
    throw error;
  }

  return 0;
};

/*
 * `--force` also stops a container still running after its input failed, and
 * succeeds when no container was ever created.
 */
const removeContainer = async (deps: TermuxRunDeps, name: string): Promise<void> => {
  await deps.run('docker', { args: ['rm', '--force', name] });
};

/*
 * Copies the outputs the container script gathered into the repository root,
 * merging them with what is there, then removes the container.
 */
const copyOutputs = async (deps: TermuxRunDeps, name: string, root: string): Promise<void> => {
  try {
    await deps.run('docker', { args: ['cp', `${name}:${containerOutputsDir}/.`, root] });
  } finally {
    await removeContainer(deps, name);
  }
};

/**
 * Runs a command in termux-docker over a snapshot of the repository.
 *
 * The tree goes in as a tar on the container's stdin rather than a bind
 * mount. A mount names a path on the daemon's host, which on a Termux device
 * is a VM that mounts only part of the phone's storage, and it would let the
 * container write back into the checkout. Listing the files through git also
 * leaves out everything ignored, the host platform's `node_modules` and build
 * output among it, at every depth.
 *
 * Resolves the command's exit code, so a caller sees the code it would have
 * seen running the command directly. A failure outside the container, such
 * as tar's or the daemon lookup's, rejects instead.
 */
export const executeTermuxRun = async (
  rawArgs: readonly string[],
  deps: TermuxRunDeps = defaultDeps,
): Promise<number> => {
  const args = parseRunArgs(rawArgs);
  const root = await deps.capture('git', ['rev-parse', '--show-toplevel']);
  const listing = await deps.capture(
    'git',
    ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  );
  const files = treeFiles(listing, file => deps.exists(path.join(root, file)));
  checkSetup(args.setup, files);

  return deps.platform === 'android' && args.runtime === 'auto'
    ? runNatively(deps, args, root)
    : runInContainer(deps, args, root, files);
};

/*
 * The extra packages dpkg doesn't report installed. dpkg-query exits non-zero
 * when it knows none by a name, which is an answer here rather than a failure.
 */
const missingExtras = async (
  deps: TermuxRunDeps,
  packages: readonly string[],
): Promise<readonly string[]> => {
  const { stdout } = await deps.execute('dpkg-query', ['-W', `-f=${dpkgFormat}`, ...packages]);

  return missingPackages(packages, stdout);
};

/*
 * What a native run is missing, as the packages to install: a base command
 * by the package that provides it, and an extra package by its own name,
 * since the caller named it exactly.
 */
const missingOnDevice = async (
  deps: TermuxRunDeps,
  args: RunArgs,
  root: string,
): Promise<readonly string[]> => {
  const commands = nativeCommands(deps.exists(path.join(root, 'Cargo.toml')));
  const found = await Promise.all(commands.map(async command => deps.hasCommand(command)));
  const missingCommands = commands.filter((_command, index) => found[index] !== true);
  const extras = args.packages.length === 0 ? [] : await missingExtras(deps, args.packages);

  return [...new Set([...missingCommands.map(packageFor), ...extras])].toSorted(localeComparer);
};

/*
 * On a Termux device, runs the command in the checkout itself. What a
 * container would install is checked rather than installed, since a test
 * command shouldn't install software on a phone; the error names the install
 * to run instead. Outputs need no copying, and the command inherits the
 * environment as it is.
 */
const runNatively = async (deps: TermuxRunDeps, args: RunArgs, root: string): Promise<number> => {
  const missing = await missingOnDevice(deps, args, root);
  if (missing.length > 0) {
    const install = `pkg install ${missing.join(' ')}`;
    throw new Error(`gtb termux run: missing Termux packages; install them with: ${install}`);
  }
  const setup = args.setup.kind === 'script' ? args.setup.path : '';

  try {
    await deps.run('sh', {
      args: ['-c', nativeScript, 'gtb-termux', setup, ...args.command],
      cwd: root,
    });
  } catch (error) {
    if (error instanceof CommandFailedError && error.command === 'sh') {
      return error.exitCode;
    }
    throw error;
  }

  return 0;
};

const runInContainer = async (
  deps: TermuxRunDeps,
  args: RunArgs,
  root: string,
  files: readonly string[],
): Promise<number> => {
  const tag = imageTag(await deps.capture('docker', ['info', '--format', '{{.Architecture}}']));
  const packages = planPackages({
    cargo: deps.exists(path.join(root, 'Cargo.toml')),
    extra: args.packages,
    tag,
  });
  const outputs: OutputsPlan = args.outputs.length === 0
    ? { kind: 'none' }
    : { kind: 'copy', name: deps.containerName(), paths: args.outputs };
  const dockerArgs = planContainerRun({
    command: args.command,
    forward: forwardedVariables(deps.env),
    outputs,
    packages,
    pnpm: planPnpm(await deps.detect(root)),
    setup: args.setup,
    tag,
  });

  if (outputs.kind === 'none') {
    return runContainer(deps, root, dockerArgs, files);
  }

  try {
    const exitCode = await runContainer(deps, root, dockerArgs, files);
    await copyOutputs(deps, outputs.name, root);

    return exitCode;
  } catch (error) {
    await removeContainer(deps, outputs.name);
    throw error;
  }
};

const runCommand = defineCommand({
  meta: {
    description: 'Run a command in a Termux userland',
    name: 'run',
  },
  run: async ({ rawArgs }) => {
    process.exitCode = await executeTermuxRun(rawArgs);
  },
});

/**
 * `gtb termux` — runs commands in a Termux userland.
 */
export const termux = defineCommand({
  meta: {
    description: 'Run commands in a Termux userland',
    name: rootNames.termux,
  },
  subCommands: { run: runCommand },
});

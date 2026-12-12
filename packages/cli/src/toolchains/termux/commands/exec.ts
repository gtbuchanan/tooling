import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { detect } from 'package-manager-detector';
import {
  CommandFailedError,
  type PipeEnd,
  type PipeOptions,
  type RunOptions,
  capture,
  pipe,
  run,
} from '#src/core/process.js';
import { containerOutputsDir } from '#src/toolchains/termux/container-script.js';
import {
  type DeclaredPackageManager,
  type OutputsPlan,
  type SetupPlan,
  forwardedVariables,
  imageTag,
  planContainerRun,
  planPackageManager,
  planPackages,
  treeFiles,
} from '#src/toolchains/termux/container.js';
import { planInstall } from '#src/toolchains/termux/install.js';

/**
 * What `gtb termux exec` was asked to do.
 */
export interface ExecArgs {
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
  readonly setup: SetupPlan;
  /**
   * Whether to install the repository's dependencies from its lockfile
   * before the command, with the package manager it declares.
   */
  readonly shouldInstall: boolean;
}

/*
 * Everything but the command, as the flags accumulate.
 */
type Flags = Omit<ExecArgs, 'command'>;

const noFlags: Flags = {
  outputs: [],
  packages: [],
  setup: { kind: 'none' },
  shouldInstall: false,
};

/**
 * Parses the arguments after `run`: gtb's own flags, then `--`, then the
 * command, whose flags never reach gtb. With no flags, `--` is optional.
 */
export const parseExecArgs = (rawArgs: readonly string[]): ExecArgs =>
  rawArgs[0]?.startsWith('-') === true
    ? parseFlags(rawArgs, noFlags)
    : withCommand(rawArgs, noFlags);

const usage = 'gtb termux exec [--install] [--output <path>]... [--package <name>]... ' +
  '[--setup <script>] -- <command>';

const withCommand = (command: readonly string[], flags: Flags): ExecArgs => {
  if (command.length === 0) {
    throw new Error(`gtb termux exec needs a command: ${usage}`);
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
      throw new Error(`gtb termux exec: --setup takes one script: ${usage}`);
    }

    return { ...flags, setup: { kind: 'script', path: value } };
  },
};

const parseFlags = (args: readonly string[], flags: Flags): ExecArgs => {
  const [flag, value, ...rest] = args;
  if (flag === '--') {
    return withCommand(args.slice(1), flags);
  }
  if (flag === '--install') {
    return parseFlags(args.slice(1), { ...flags, shouldInstall: true });
  }
  const apply = flag === undefined ? undefined : flagAppliers[flag];
  if (apply !== undefined) {
    if (value === undefined || value.startsWith('-')) {
      throw new Error(`gtb termux exec: ${String(flag)} needs a value: ${usage}`);
    }

    return parseFlags(rest, apply(flags, value));
  }
  if (flag?.startsWith('-') === true) {
    throw new Error(`gtb termux exec: unknown flag ${flag}: ${usage}`);
  }

  throw new Error(`gtb termux exec needs -- before the command: ${usage}`);
};

/**
 * Side-effecting I/O the runner depends on, injected so the orchestration is
 * testable without Docker, git or tar.
 */
export interface TermuxExecDeps {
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
  readonly exists: (file: string) => boolean;
  readonly pipe: (producer: PipeEnd, consumer: PipeEnd, options: PipeOptions) => Promise<void>;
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

/**
 * The real I/O {@link executeTermuxExec} runs on.
 */
export const defaultExecDeps: TermuxExecDeps = {
  capture,
  containerName: () => `gtb-termux-${randomUUID()}`,
  detect: detectDeclared,
  env: process.env,
  exists: existsSync,
  pipe,
  run,
};

/*
 * The container sources the setup script from the streamed snapshot, so it
 * has to be one of the files listed for it: inside the repository, present,
 * and not ignored.
 */
const checkSetup = (setup: SetupPlan, files: readonly string[]): void => {
  if (setup.kind === 'script' && !files.includes(path.posix.normalize(setup.path))) {
    throw new Error(
      `gtb termux exec: --setup ${setup.path} is not a file in the repository the container gets`,
    );
  }
};

/*
 * Runs the container, resolving the command's exit code. Any other failure
 * rejects.
 */
const runContainer = async (
  deps: TermuxExecDeps,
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
const removeContainer = async (deps: TermuxExecDeps, name: string): Promise<void> => {
  await deps.run('docker', { args: ['rm', '--force', name] });
};

/*
 * Copies the outputs the container script gathered into the repository root,
 * merging them with what is there, then removes the container.
 */
const copyOutputs = async (deps: TermuxExecDeps, name: string, root: string): Promise<void> => {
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
export const executeTermuxExec = async (
  rawArgs: readonly string[],
  deps: TermuxExecDeps = defaultExecDeps,
): Promise<number> => execTermux(parseExecArgs(rawArgs), deps);

/**
 * {@link executeTermuxExec} over arguments already parsed, for a command that
 * builds them some other way.
 */
export const execTermux = async (
  args: ExecArgs,
  deps: TermuxExecDeps = defaultExecDeps,
): Promise<number> => {
  const { command, outputs: paths, packages: extra, setup, shouldInstall } = args;
  const tag = imageTag(await deps.capture('docker', ['info', '--format', '{{.Architecture}}']));
  const root = await deps.capture('git', ['rev-parse', '--show-toplevel']);
  const listing = await deps.capture(
    'git',
    ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  );
  const files = treeFiles(listing, file => deps.exists(path.join(root, file)));
  checkSetup(setup, files);
  const declared = await deps.detect(root);
  const packageManager = planPackageManager(declared);
  const packages = planPackages({
    cargo: deps.exists(path.join(root, 'Cargo.toml')),
    extra,
    tag,
  });
  const outputs: OutputsPlan = paths.length === 0
    ? { kind: 'none' }
    : { kind: 'copy', name: deps.containerName(), paths };
  const dockerArgs = planContainerRun({
    command,
    forward: forwardedVariables(deps.env),
    install: shouldInstall ? planInstall(declared) : [],
    outputs,
    packageManager,
    packages,
    setup,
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

/**
 * `gtb termux exec` — runs a command in a Termux userland.
 */
export const execCommand = defineCommand({
  meta: {
    description: 'Run a command in a Termux userland',
    name: 'exec',
  },
  run: async ({ rawArgs }) => {
    process.exitCode = await executeTermuxExec(rawArgs);
  },
});

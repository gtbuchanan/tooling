import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { detect } from 'package-manager-detector';
import { rootNames } from '#src/core/command-names.js';
import {
  CommandFailedError,
  type PipeEnd,
  type PipeOptions,
  capture,
  pipe,
} from '#src/core/process.js';
import {
  type DeclaredPackageManager,
  basePackages,
  imageTag,
  planContainerRun,
  planPnpm,
  treeFiles,
} from '#src/toolchains/termux/container.js';

/**
 * The command to run, from the arguments after `run`. A leading `--` is
 * dropped, so the command's own flags never reach gtb.
 */
export const resolveCommand = (rawArgs: readonly string[]): readonly string[] => {
  const command = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
  if (command.length === 0) {
    throw new Error('gtb termux run needs a command: gtb termux run -- <command>');
  }

  return command;
};

/**
 * Side-effecting I/O the runner depends on, injected so the orchestration is
 * testable without Docker, git or tar.
 */
export interface TermuxRunDeps {
  readonly capture: (command: string, args: readonly string[]) => Promise<string>;
  readonly detect: (dir: string) => Promise<DeclaredPackageManager | undefined>;
  readonly exists: (file: string) => boolean;
  readonly pipe: (producer: PipeEnd, consumer: PipeEnd, options: PipeOptions) => Promise<void>;
}

/*
 * The package manager the repository declares, looking no further up than
 * its root, as discovery does.
 */
const detectDeclared = async (dir: string): Promise<DeclaredPackageManager | undefined> =>
  (await detect({ cwd: dir, stopDir: dir })) ?? undefined;

const defaultDeps: TermuxRunDeps = { capture, detect: detectDeclared, exists: existsSync, pipe };

/**
 * Runs a command in termux-docker over a snapshot of the repository.
 *
 * The tree goes in as a tar on the container's stdin rather than a bind
 * mount. A mount names a path on the daemon's host, which on a Termux device
 * is a VM that mounts only part of the phone's storage, and it would let the
 * container write back into the checkout. Listing the files through git also
 * leaves out everything ignored, the host platform's `node_modules` and build
 * output among it, at every depth.
 */
export const executeTermuxRun = async (
  rawArgs: readonly string[],
  deps: TermuxRunDeps = defaultDeps,
): Promise<void> => {
  const command = resolveCommand(rawArgs);
  const tag = imageTag(await deps.capture('docker', ['info', '--format', '{{.Architecture}}']));
  const root = await deps.capture('git', ['rev-parse', '--show-toplevel']);
  const listing = await deps.capture(
    'git',
    ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  );
  const files = treeFiles(listing, file => deps.exists(path.join(root, file)));
  const pnpm = planPnpm(await deps.detect(root));

  await deps.pipe(
    { args: ['-c', '-f', '-', '-C', root, '--null', '-T', '-'], command: 'tar' },
    {
      args: planContainerRun({ command, packages: basePackages, pnpm, tag }),
      command: 'docker',
    },
    { input: files.join('\0') },
  );
};

/**
 * The exit code gtb takes from `error`: the container's, when the command run
 * inside it failed, so a caller sees the code it would have seen running the
 * command directly. Any other failure has no code to pass on.
 */
export const containerExitCode = (error: unknown): number | undefined =>
  error instanceof CommandFailedError && error.command === 'docker' ? error.exitCode : undefined;

const run = defineCommand({
  meta: {
    description: 'Run a command in a Termux userland',
    name: 'run',
  },
  run: async ({ rawArgs }) => {
    try {
      await executeTermuxRun(rawArgs);
    } catch (error) {
      const exitCode = containerExitCode(error);
      if (exitCode === undefined) {
        throw error;
      }
      process.exitCode = exitCode;
    }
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
  subCommands: { run },
});

import path from 'node:path';
import type { PipeEnd, PipeOptions } from '#src/core/process.js';
import type { TermuxExecDeps } from '#src/toolchains/termux/commands/exec.js';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';

interface PipeCall {
  readonly consumer: PipeEnd;
  readonly options: PipeOptions;
  readonly producer: PipeEnd;
}

export interface StubOptions {
  readonly architecture?: string;
  /**
   * Whether the repository root holds a Cargo.toml. Every other file exists
   * unless listed in `missing`.
   */
  readonly cargo?: boolean;
  readonly containerName?: string;
  readonly declared?: DeclaredPackageManager;
  readonly env?: NodeJS.ProcessEnv;
  readonly files?: readonly string[];
  readonly missing?: readonly string[];
  /**
   * What the pipe rejects with; it resolves when omitted.
   */
  readonly pipeError?: Error;
  /**
   * The host platform; `linux` when omitted.
   */
  readonly platform?: NodeJS.Platform;
  readonly root?: string;
  /**
   * What `mise tasks info` prints; it fails, as for an unknown task, when
   * omitted.
   */
  readonly taskInfo?: string;
  /**
   * What `run` rejects with; it resolves when omitted.
   */
  readonly runError?: Error;
  /**
   * Commands missing from PATH; every other one is found.
   */
  readonly missingCommands?: readonly string[];
  /**
   * Packages dpkg reports as not installed; every other one is.
   */
  readonly uninstalled?: readonly string[];
}

export interface StubDeps {
  readonly deps: TermuxExecDeps;
  readonly pipeCalls: readonly PipeCall[];
  /**
   * Each `run`, as the command followed by its arguments.
   */
  readonly runCalls: readonly (readonly string[])[];
  /**
   * The working directory of each `run`.
   */
  readonly runCwds: readonly (string | undefined)[];
}

/**
 * Answers `docker info`, `git rev-parse` and `git ls-files` from the options,
 * and records each pipe and run.
 */
export const stubDeps = (options: StubOptions = {}): StubDeps => {
  const root = options.root ?? path.join(path.sep, 'repo');
  const missing = new Set((options.missing ?? []).map(file => path.join(root, file)));
  const pipeCalls: PipeCall[] = [];
  const runCalls: (readonly string[])[] = [];
  const runCwds: (string | undefined)[] = [];
  const uninstalled = new Set(options.uninstalled);
  const answer = (command: string, args: readonly string[]): string => {
    if (command === 'docker' || command === 'uname') return options.architecture ?? 'aarch64';
    if (args.includes('rev-parse')) return root;
    return (options.files ?? []).map(file => `${file}\0`).join('');
  };

  return {
    deps: {
      capture: (command, args) => {
        if (command === 'mise') {
          return options.taskInfo === undefined
            ? Promise.reject(new Error('mise ERROR Task not found'))
            : Promise.resolve(options.taskInfo);
        }
        return Promise.resolve(answer(command, args));
      },
      containerName: () => options.containerName ?? 'gtb-termux-test',
      detect: dir => Promise.resolve(dir === root ? options.declared : undefined),
      env: options.env ?? {},
      hasCommand: name => Promise.resolve(!(options.missingCommands ?? []).includes(name)),
      execute: (_command, args) => Promise.resolve({
        exitCode: 0,
        stderr: '',
        stdout: args
          .filter(arg => !arg.startsWith('-'))
          .map(name => `${name}\t${uninstalled.has(name) ? 'not-installed' : 'installed'}`)
          .join('\n'),
      }),
      exists: file => (file === path.join(root, 'Cargo.toml')
        ? options.cargo === true
        : !missing.has(file)),
      pipe: (producer, consumer, pipeOptions) => {
        pipeCalls.push({ consumer, options: pipeOptions, producer });
        return options.pipeError === undefined
          ? Promise.resolve()
          : Promise.reject(options.pipeError);
      },
      platform: options.platform ?? 'linux',
      run: (command, runOptions) => {
        runCalls.push([command, ...(runOptions?.args ?? [])]);
        runCwds.push(runOptions?.cwd);
        return options.runError === undefined
          ? Promise.resolve()
          : Promise.reject(options.runError);
      },
    },
    pipeCalls,
    runCalls,
    runCwds,
  };
};

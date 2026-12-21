import { defineCommand } from 'citty';
import { type CliSource, discoverWorkspace } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import { hasMembers } from '#src/toolchains/mise/task-info.js';
import {
  type ExecArgs,
  type TermuxExecDeps,
  defaultExecDeps,
  execTermux,
  parseExecArgs,
} from '#src/toolchains/termux/commands/exec.js';

/**
 * What runs a task: turbo, or gtb's mise aggregate of its name.
 */
export type TaskRunner = 'mise' | 'turbo';

/*
 * The tree sits outside every path mise trusts by default, wherever it was
 * copied. Termux's tools come from pkg, so the run installs none of mise's,
 * and --skip-tools keeps a pin with no Termux build from failing it. The
 * task's arguments reach the aggregate's own command, `gtb turbo run`.
 */
const miseRun = [
  'sh',
  '-c',
  'MISE_TRUSTED_CONFIG_PATHS="$PWD" exec mise run --skip-tools "$@"',
  'mise-run',
] as const;

/*
 * A repository with no Node project runs the gtb it pins in mise, which the
 * run's install puts there. --skip-tools would hide it, so the run keeps
 * mise's tools on PATH but installs none of the repository's other pins, whose
 * Termux builds come from pkg, whatever the device's mise config says.
 */
const miseRunWithTools = [
  'sh',
  '-c',
  'MISE_TRUSTED_CONFIG_PATHS="$PWD" MISE_TASK_RUN_AUTO_INSTALL=false exec mise run "$@"',
  'mise-run',
] as const;

/*
 * gtb from mise, in a repository that declares no package manager. One that
 * declares one runs gtb from PATH alongside its own dependencies, as before.
 */
const isNodeFree = (cli: CliSource): boolean =>
  cli.kind === 'path' && cli.packageManager === undefined;

const planCommand = (
  args: ExecArgs,
  cli: CliSource,
  runner: TaskRunner,
): readonly string[] => {
  if (!isNodeFree(cli)) {
    return runner === 'mise'
      ? [...miseRun, ...args.command]
      : [...gtbCommand(cli), 'turbo', 'run', ...args.command];
  }
  if (runner === 'turbo') {
    throw new Error(
      `gtb termux run: \`mise tasks info ${args.command[0] ?? ''}\` found no gtb mise ` +
      'aggregate with members, or failed, and a repository with no Node project has ' +
      'no turbo to fall back on',
    );
  }

  return [...miseRunWithTools, ...args.command];
};

/**
 * The exec `gtb termux run` performs for `args`, whose command is the task and
 * its arguments: the repository's dependencies installed, then the task run by
 * `runner`. turbo runs it through gtb as mise tasks and overrides run gtb, by
 * the repository's own package manager, since nothing puts
 * `node_modules/.bin` on PATH in the container. A repository with no Node
 * project installs its mise pin of gtb instead, and runs the aggregate.
 */
export const planTask = (
  args: ExecArgs,
  cli: CliSource,
  runner: TaskRunner = 'turbo',
): ExecArgs => ({
  ...args,
  command: planCommand(args, cli, runner),
  install: isNodeFree(cli) ? { kind: 'gtb' } : { kind: 'dependencies' },
});

/**
 * Which runner a task takes: gtb's mise aggregate of its name wherever that
 * has members, the repository's own tasks named into its categories, which
 * turbo alone would skip, and turbo otherwise, as where the CLI predates the
 * aggregates or the host has no mise.
 */
export const chooseRunner = async (
  task: string | undefined,
  capture: TermuxExecDeps['capture'],
): Promise<TaskRunner> => {
  if (task === undefined) {
    return 'turbo';
  }
  try {
    return hasMembers(await capture('mise', ['tasks', 'info', task, '--json'])) ? 'mise' : 'turbo';
  } catch {
    return 'turbo';
  }
};

/**
 * Side-effecting I/O the task runner depends on, beyond the run's.
 */
export interface TermuxTaskDeps extends TermuxExecDeps {
  /**
   * Where the repository's `gtb` comes from, as discovery finds it.
   */
  readonly cliSource: () => Promise<CliSource>;
}

const defaultTaskDeps: TermuxTaskDeps = {
  ...defaultExecDeps,
  cliSource: async () => {
    const { cli } = await discoverWorkspace({ capabilities: [], cwd: process.cwd() });

    return cli;
  },
};

/**
 * Runs a turbo task in a Termux userland, after installing the dependencies.
 */
export const executeTermuxTask = async (
  rawArgs: readonly string[],
  deps: TermuxTaskDeps = defaultTaskDeps,
): Promise<number> => {
  const args = parseExecArgs(rawArgs);
  const runner = await chooseRunner(args.command[0], deps.capture);

  return execTermux(planTask(args, await deps.cliSource(), runner), deps);
};

/**
 * `gtb termux run` — runs a turbo task in a Termux userland.
 */
export const taskCommand = defineCommand({
  meta: {
    description: 'Run a turbo task in a Termux userland, after installing dependencies',
    name: 'run',
  },
  run: async ({ rawArgs }) => {
    process.exitCode = await executeTermuxTask(rawArgs);
  },
});

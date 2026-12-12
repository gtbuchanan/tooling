import { defineCommand } from 'citty';
import { type CliSource, discoverWorkspace } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import {
  type ExecArgs,
  type TermuxExecDeps,
  defaultExecDeps,
  execTermux,
  parseExecArgs,
} from '#src/toolchains/termux/commands/exec.js';

/**
 * The exec `gtb termux run` performs for `args`, whose command is the turbo
 * task and its arguments: the repository's dependencies installed, then the
 * task run through gtb as mise tasks and overrides run it, by the
 * repository's own package manager, since nothing puts `node_modules/.bin`
 * on PATH in the container.
 */
export const planTask = (args: ExecArgs, cli: CliSource): ExecArgs => ({
  ...args,
  command: [...gtbCommand(cli), 'turbo', 'run', ...args.command],
  shouldInstall: true,
});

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
): Promise<number> => execTermux(planTask(parseExecArgs(rawArgs), await deps.cliSource()), deps);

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

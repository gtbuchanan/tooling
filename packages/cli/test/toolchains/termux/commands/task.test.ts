import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import { parseExecArgs } from '#src/toolchains/termux/commands/exec.js';
import {
  chooseRunner,
  executeTermuxTask,
  planTask,
} from '#src/toolchains/termux/commands/task.js';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';
import { stubDeps } from '#test/toolchains/termux/commands/stub-deps.js';

const dependency: CliSource = { kind: 'dependency', packageManager: 'pnpm' };

describe.concurrent(planTask, () => {
  /*
   * As mise tasks and overrides run it, through the repository's own package
   * manager, since nothing puts node_modules/.bin on PATH in the container.
   */
  it('runs the turbo task through gtb as the repository runs it', ({ expect }) => {
    const args = parseExecArgs(['--', 'build:ci', '--concurrency=1']);

    expect(planTask(args, dependency).command)
      .toStrictEqual(['pnpm', 'exec', 'gtb', 'turbo', 'run', 'build:ci', '--concurrency=1']);
  });

  it('runs gtb from source in the repository that vendors it', ({ expect }) => {
    const cli: CliSource = { dir: '/repo/packages/cli', kind: 'workspace', packageManager: 'pnpm' };

    expect(planTask(parseExecArgs(['--', 'build:ci']), cli).command.slice(0, 3))
      .toStrictEqual(['pnpm', 'run', 'gtb']);
  });

  it('installs the dependencies first', ({ expect }) => {
    expect(planTask(parseExecArgs(['--', 'build:ci']), dependency).install)
      .toStrictEqual({ kind: 'dependencies' });
  });

  // The frozen install then names what's missing, where skipping it would not
  it('installs the dependencies where it can\'t tell the package manager', ({ expect }) => {
    const cli: CliSource = { kind: 'dependency', packageManager: undefined };

    expect(planTask(parseExecArgs(['--', 'build:ci']), cli).install)
      .toStrictEqual({ kind: 'dependencies' });
  });

  it('keeps the run flags', ({ expect }) => {
    const args = parseExecArgs(['--output', 'dist/coverage', '--', 'build:ci']);

    expect(planTask(args, dependency).outputs).toStrictEqual(['dist/coverage']);
  });
});

// The shell script a mise run executes, and the arguments it passes on
const miseRunOf = (rawArgs: readonly string[]) => {
  const { command } = planTask(parseExecArgs(rawArgs), dependency, 'mise');

  // sh -c <script> <name> <arguments...>
  return { passed: command.slice(4), script: command[2] };
};

describe.concurrent('planTask with the mise runner', () => {
  // Termux's tools come from pkg, and a pin with no Termux build would fail the run
  it('runs the mise aggregate without installing mise\'s tools', ({ expect }) => {
    expect(miseRunOf(['--', 'build:ci']).script).toContain('exec mise run --skip-tools "$@"');
  });

  // They reach the aggregate's own command, `gtb turbo run`
  it('passes the task and its arguments to mise', ({ expect }) => {
    expect(miseRunOf(['--', 'build:ci', '--concurrency=1']).passed)
      .toStrictEqual(['build:ci', '--concurrency=1']);
  });

  // The copied tree sits outside every path mise trusts by default
  it('trusts the tree\'s mise config', ({ expect }) => {
    expect(miseRunOf(['--', 'build:ci']).script).toContain('MISE_TRUSTED_CONFIG_PATHS="$PWD"');
  });

  // The aggregate runs gtb from node_modules
  it('installs the dependencies first', ({ expect }) => {
    const args = parseExecArgs(['--', 'build:ci']);

    expect(planTask(args, dependency, 'mise').install).toStrictEqual({ kind: 'dependencies' });
  });

  // A Node project's gtb on PATH, as an hk-only adopter's, keeps its frozen install
  it('installs the dependencies of a repository with gtb on PATH', ({ expect }) => {
    const cli: CliSource = { kind: 'path', packageManager: 'pnpm' };

    expect(planTask(parseExecArgs(['--', 'build:ci']), cli, 'mise').install)
      .toStrictEqual({ kind: 'dependencies' });
  });
});

const fromMise: CliSource = { kind: 'path', packageManager: undefined };

// A repository with no Node project, whose gtb is a mise pin
const nodeFreeScript = () =>
  planTask(parseExecArgs(['--', 'build:ci']), fromMise, 'mise').command[2];

describe.concurrent('planTask where gtb comes from mise', () => {
  // The repository's pin and mise.lock decide its version
  it('installs gtb through mise', ({ expect }) => {
    expect(planTask(parseExecArgs(['--', 'build:ci']), fromMise, 'mise').install)
      .toStrictEqual({ kind: 'gtb' });
  });

  // --skip-tools would leave the gtb mise installed off PATH
  it('runs the aggregate with mise\'s tools on PATH', ({ expect }) => {
    expect(nodeFreeScript()).toMatch(/exec mise run "\$@"$/v);
  });

  // A device's mise config may leave it on; Termux builds come from pkg
  it('installs none of the repository\'s other pins', ({ expect }) => {
    expect(nodeFreeScript()).toContain('MISE_TASK_RUN_AUTO_INSTALL=false');
  });

  // turbo runs from node_modules, which such a repository has none of
  it('refuses a task without a mise aggregate', ({ expect }) => {
    expect(() => planTask(parseExecArgs(['--', 'build:ci']), fromMise, 'turbo'))
      .toThrow('build:ci');
  });

  // chooseRunner takes turbo when mise can't describe the task at all
  it('names mise\'s probe as a cause', ({ expect }) => {
    expect(() => planTask(parseExecArgs(['--', 'build:ci']), fromMise, 'turbo'))
      .toThrow('mise tasks info');
  });
});

// What `mise tasks info` prints for an aggregate with `dependsPost` after its own command
const infoWith = (dependsPost: readonly string[]) => () =>
  Promise.resolve(JSON.stringify({ depends: [], depends_post: dependsPost }));

const unknownTask = () => Promise.reject(new Error('mise ERROR Task not found: build:ci'));

describe.concurrent(chooseRunner, () => {
  it('takes mise where the aggregate has members', async ({ expect }) => {
    await expect(chooseRunner('build:ci', infoWith(['test:*:fast']))).resolves.toBe('mise');
  });

  it('takes turbo where the aggregate runs only turbo', async ({ expect }) => {
    await expect(chooseRunner('build:ci', infoWith([]))).resolves.toBe('turbo');
  });

  // An older CLI generates no aggregate, and the host may not have mise at all
  it('takes turbo where mise can\'t describe the task', async ({ expect }) => {
    await expect(chooseRunner('build:ci', unknownTask)).resolves.toBe('turbo');
  });

  it('takes turbo without a task to ask about', async ({ expect }) => {
    await expect(chooseRunner(undefined, infoWith(['test:*:fast']))).resolves.toBe('turbo');
  });

  it('asks mise about the task it was given', async ({ expect }) => {
    const asked: string[][] = [];
    const capture = (command: string, args: readonly string[]) => {
      asked.push([command, ...args]);
      return Promise.resolve('');
    };

    await chooseRunner('test:slow', capture);

    expect(asked).toStrictEqual([['mise', 'tasks', 'info', 'test:slow', '--json']]);
  });
});

/*
 * A Termux device with a pnpm repository, where the command runs natively and
 * its arguments end the run, and mise prints `taskInfo` for the task.
 */
const onDevice = (taskInfo?: string) => {
  const declared: DeclaredPackageManager = { agent: 'pnpm', name: 'pnpm', version: '12.0.0' };
  const stub = stubDeps({
    declared,
    platform: 'android',
    ...(taskInfo !== undefined && { taskInfo }),
  });

  return { deps: { ...stub.deps, cliSource: () => Promise.resolve(dependency) }, stub };
};

describe.concurrent(executeTermuxTask, () => {
  it('runs the mise aggregate where it has members', async ({ expect }) => {
    const { deps, stub } = onDevice(JSON.stringify({ depends: [], depends_post: ['test:*:fast'] }));

    await executeTermuxTask(['--', 'build:ci'], deps);

    expect(stub.runCalls[0]?.slice(-2)).toStrictEqual(['mise-run', 'build:ci']);
  });

  // sh -c <script> gtb-termux <setup> <install> <command...>
  it('installs gtb from mise for a repository that runs it from there', async ({ expect }) => {
    const stub = stubDeps({
      platform: 'android',
      taskInfo: JSON.stringify({ depends: [], depends_post: ['test:*:fast'] }),
    });

    const run = executeTermuxTask(['--', 'build:ci'], {
      ...stub.deps,
      cliSource: () => Promise.resolve(fromMise),
    });

    await expect(run).resolves.toBe(0);
    expect(stub.runCalls[0]?.[5]).toBe('mise install npm:@gtbuchanan/cli');
  });

  it('runs turbo where mise doesn\'t know the task', async ({ expect }) => {
    const { deps, stub } = onDevice();

    await executeTermuxTask(['--', 'build:ci'], deps);

    expect(stub.runCalls[0]?.slice(-3)).toStrictEqual(['turbo', 'run', 'build:ci']);
  });
});

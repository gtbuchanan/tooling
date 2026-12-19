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
    expect(planTask(parseExecArgs(['--', 'build:ci']), dependency).shouldInstall).toBe(true);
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
  // mise's npm backend panics in Termux, and the repository's tools come from pkg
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

    expect(planTask(args, dependency, 'mise').shouldInstall).toBe(true);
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

  it('runs turbo where mise doesn\'t know the task', async ({ expect }) => {
    const { deps, stub } = onDevice();

    await executeTermuxTask(['--', 'build:ci'], deps);

    expect(stub.runCalls[0]?.slice(-3)).toStrictEqual(['turbo', 'run', 'build:ci']);
  });
});

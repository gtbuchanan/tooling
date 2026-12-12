import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import { parseExecArgs } from '#src/toolchains/termux/commands/exec.js';
import { planTask } from '#src/toolchains/termux/commands/task.js';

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

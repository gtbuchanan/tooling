import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import { miseGenerateTasks } from '#src/toolchains/mise/generate-tasks.js';
import { cliOnPath, makeDiscovery, makePackage } from '#test/helpers.js';

const pnpm: CliSource = { kind: 'dependency', packageManager: 'pnpm' };

// A single-package repository whose package.json defines `scripts`
const repoWith = (scripts: readonly string[], cli: CliSource = pnpm) =>
  makeDiscovery([makePackage({ generateScripts: scripts })], { cli });

const noneTaken: ReadonlySet<string> = new Set();

describe.concurrent(miseGenerateTasks, () => {
  it('runs a script through the package manager', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a']), noneTaken);

    expect(tasks).toHaveProperty(['generate:a', 'run'], 'pnpm run generate:a');
  });

  it('runs a script through npm where no package manager was found', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a'], cliOnPath), noneTaken);

    expect(tasks).toHaveProperty(['generate:a', 'run'], 'npm run generate:a');
  });

  it('groups the scripts under generate', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a', 'generate:b']), noneTaken);

    expect(tasks).toHaveProperty(['generate', 'depends'], ['generate:a', 'generate:b']);
  });

  it('generates nothing without a script', ({ expect }) => {
    expect(miseGenerateTasks(repoWith([]), noneTaken)).toStrictEqual({});
  });

  it('leaves out a script whose name the repository takes', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a']), new Set(['generate:a']));

    expect(tasks).not.toHaveProperty('generate:a');
  });

  // The repository's own task by that name runs in its place
  it('still groups a script whose name the repository takes', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a']), new Set(['generate:a']));

    expect(tasks).toHaveProperty(['generate', 'depends'], ['generate:a']);
  });

  it('leaves out generate where the repository takes the name', ({ expect }) => {
    const tasks = miseGenerateTasks(repoWith(['generate:a']), new Set(['generate']));

    expect(tasks).not.toHaveProperty('generate');
  });
});

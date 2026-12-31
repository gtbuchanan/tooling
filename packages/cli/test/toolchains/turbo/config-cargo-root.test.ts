import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { TurboSettings } from '#src/tasks/toolchain.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { forbiddenRootScripts, generateTurboJson } from '#src/toolchains/turbo/config.js';
import { rootPackageTasks } from '#src/toolchains/turbo/root-package.js';
import { makeDiscovery, makePackage, monorepoOf } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

// What the Rust toolchain asks of turbo, reduced to what decides the root's keys
const cargoSettings: TurboSettings = {
  futureFlags: ['experimentalCargoWorkspaces'],
  overrides: [],
  runsUnder: ['check', 'lint'],
  tasks: [{ aggregates: ['pack'], name: 'pack:cargo' }],
};

// A single-package root that lints with ESLint, so it has a leaf of its own
const eslintRoot = (): WorkspaceDiscovery =>
  makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

const rootKeysOf = (tasks: Readonly<Record<string, unknown>>): readonly string[] =>
  Object.keys(tasks).filter(key => key.startsWith('//#'));

const tasksOf = (discovery: WorkspaceDiscovery, settings = cargoSettings) =>
  generateTurboJson(turboContext(discovery, settings)).tasks;

/*
 * turbo treats a single-package root beside a Cargo workspace as the
 * monorepo root `//`, so the root's tasks run only under `//#` keys.
 */
describe.concurrent('generateTurboJson (single-package root beside a Cargo workspace)', () => {
  it('keys the root\'s leaf as a root task', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(
      ['//#lint:eslint', 'outputs'],
      ['dist/.eslintcache', 'dist/findings/eslint.sarif'],
    );
  });

  // The root variant hashes every file the root's ESLint lints, crates included
  it('hashes a root leaf over the root\'s files', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(['//#lint:eslint', 'inputs'], ['$TURBO_DEFAULT$']);
  });

  it('points a root leaf\'s edges at root tasks', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(['//#lint:eslint', 'dependsOn'], ['//#transit']);
  });

  it('rolls the root\'s leaves up through a root aggregate', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(['//#lint', 'dependsOn'], ['//#lint:eslint']);
  });

  it('leaves out of a root aggregate what the root doesn\'t run', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(['//#check', 'dependsOn'], ['//#lint']);
  });

  it('keeps a toolchain\'s own task off the root', ({ expect }) => {
    expect(tasksOf(eslintRoot())).not.toHaveProperty(['//#pack']);
  });

  it('keeps the bare key serving the Cargo packages', ({ expect }) => {
    expect(tasksOf(eslintRoot())).toHaveProperty(['lint', 'dependsOn'], ['lint:eslint']);
  });

  it('keys nothing at the root without a monorepo flag', ({ expect }) => {
    const tasks = tasksOf(eslintRoot(), { ...cargoSettings, futureFlags: [] });

    expect(rootKeysOf(tasks)).toStrictEqual([]);
  });

  it('keys nothing more at a pnpm monorepo\'s root', ({ expect }) => {
    const packages = monorepoOf({ capabilities: new Set([eslint]) });
    const tasks = tasksOf(makeDiscovery(packages));

    expect(rootKeysOf(tasks)).toStrictEqual([]);
  });
});

// A root script would become a root aggregate's command, in place of its members
describe.concurrent('forbiddenRootScripts (single-package root beside a Cargo workspace)', () => {
  it('lists the aggregates the root carries', ({ expect }) => {
    const scripts = forbiddenRootScripts(turboContext(eslintRoot(), cargoSettings));

    expect(scripts).toStrictEqual(['build', 'build:ci', 'check', 'lint', 'pack', 'transit']);
  });
});

describe.concurrent(rootPackageTasks, () => {
  // As an e2e test's need of `pack` would, whose members include a toolchain's
  it('keeps a toolchain\'s task off the root behind an aggregate a leaf needs', ({ expect }) => {
    const tasks = rootPackageTasks(
      [
        ['test:e2e', { dependsOn: ['pack'] }],
        ['pack', { dependsOn: ['pack:cargo'] }],
        ['pack:cargo', { cache: true }],
      ],
      ['test:e2e'],
      ['pack:cargo'],
    );

    expect(tasks.map(([key]) => key)).toStrictEqual(['//#test:e2e', '//#pack']);
  });
});

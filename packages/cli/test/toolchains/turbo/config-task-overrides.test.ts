import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { fromRoot } from '#src/tasks/leaf.js';
import type { TaskOverride, TurboSettings } from '#src/tasks/toolchain.js';
import { coverageCodecovUploadLeaf } from '#src/toolchains/codecov/leaves.js';
import { generateTurboJson } from '#src/toolchains/turbo/config.js';
import { vitestTests } from '#src/toolchains/vitest/capabilities.js';
import { makeDiscovery, makePackage, monorepoOf } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

// A monorepo whose packages no leaf applies to
const leaflessDiscovery = (): WorkspaceDiscovery => makeDiscovery(monorepoOf());

const settingsWith = (...overrides: readonly TaskOverride[]): TurboSettings =>
  ({ futureFlags: [], overrides, runsUnder: [], tasks: [] });

const overrideOf = (): TaskOverride => ({
  command: ['cargo', build.packageName()],
  package: build.packageName(),
  task: 'lint',
});

describe.concurrent('generateTurboJson (task overrides)', () => {
  it('declares an override under its package with its command, cached', ({ expect }) => {
    const override = overrideOf();

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${override.package}#lint`]).toStrictEqual({
      cache: true,
      command: override.command,
    });
  });

  /*
   * turbo takes a package's own entry in place of the task's, merging
   * nothing, so the override would otherwise drop the task's edges.
   */
  it('keeps the dependencies of the task it overrides', ({ expect }) => {
    const override = overrideOf();
    const toolTask = build.packageName();
    const settings: TurboSettings = {
      ...settingsWith(override),
      runsUnder: ['lint'],
      tasks: [{ aggregates: ['lint'], name: toolTask }],
    };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks[`${override.package}#lint`]).toHaveProperty('dependsOn', [toolTask]);
  });

  /*
   * A task with no command in a package still hashes into its dependents,
   * so a package can drop the edges that reach no work of its own.
   */
  it('replaces the dependencies of the task it overrides where it names them', ({ expect }) => {
    const toolTask = build.packageName();
    const override: TaskOverride = { ...overrideOf(), dependsOn: [] };
    const settings: TurboSettings = {
      ...settingsWith(override),
      runsUnder: ['lint'],
      tasks: [{ aggregates: ['lint'], name: toolTask }],
    };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks[`${override.package}#lint`]).toHaveProperty('dependsOn', []);
  });

  it('keeps turbo\'s own command where an override names none', ({ expect }) => {
    const { package: pkg, task } = overrideOf();
    const override: TaskOverride = { dependsOn: [], package: pkg, task };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${pkg}#${task}`]).toStrictEqual({ cache: true, dependsOn: [] });
  });

  it('leaves task commands off for overrides naming no command', ({ expect }) => {
    const { package: pkg, task } = overrideOf();
    const settings = settingsWith({ dependsOn: [], package: pkg, task });

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result).not.toHaveProperty('futureFlags');
  });

  it('declares the outputs an override leaves', ({ expect }) => {
    const binary = `target/release/${build.packageName()}`;
    const override = { ...overrideOf(), outputs: [fromRoot(binary), 'out/**'] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${override.package}#lint`])
      .toHaveProperty('outputs', [`$TURBO_ROOT$/${binary}`, 'out/**']);
  });

  it('hashes the environment variables an override names', ({ expect }) => {
    const variable = build.packageName().toUpperCase().replaceAll('-', '_');
    const override = { ...overrideOf(), env: [variable] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${override.package}#lint`]).toHaveProperty('env', [variable]);
  });

  it('passes through the environment variables an override passes unhashed', ({ expect }) => {
    const variable = build.packageName().toUpperCase().replaceAll('-', '_');
    const override = { ...overrideOf(), passThroughEnv: [variable] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${override.package}#lint`])
      .toHaveProperty('passThroughEnv', [variable]);
  });

  // An upload stays uncached, so every run reports to Codecov
  it('keeps the cache: false of the task it overrides', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([vitestTests]) })]);
    const override = { ...overrideOf(), task: coverageCodecovUploadLeaf.name };

    const result = generateTurboJson(turboContext(discovery, settingsWith(override)));

    expect(result.tasks[`${override.package}#${override.task}`]).toHaveProperty('cache', false);
  });

  // A Cargo-only repository has no package running the upload leaf to declare it
  it('starts an override from its leaf where no package runs the leaf', ({ expect }) => {
    const override = { ...overrideOf(), task: coverageCodecovUploadLeaf.name };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[`${override.package}#${override.task}`])
      .toHaveProperty('env', ['CI', 'CODECOV_TOKEN']);
  });

  it('declares the leaf an override names where no package runs it', ({ expect }) => {
    const override = { ...overrideOf(), task: coverageCodecovUploadLeaf.name };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settingsWith(override)));

    expect(result.tasks[override.task])
      .toStrictEqual({ cache: false, env: ['CI', 'CODECOV_TOKEN'] });
  });

  it('turns on task commands for an override', ({ expect }) => {
    const settings = settingsWith(overrideOf());
    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.futureFlags).toStrictEqual({ experimentalTaskCommand: true });
  });
});

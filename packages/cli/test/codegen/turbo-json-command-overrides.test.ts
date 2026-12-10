import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { generateTurboJson } from '#src/codegen/turbo-config.js';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { CommandOverride, TurboSettings } from '#src/tasks/toolchain.js';
import { makeDiscovery, monorepoOf } from '#test/helpers.js';

// A monorepo whose packages no leaf applies to
const leaflessDiscovery = (): WorkspaceDiscovery => makeDiscovery(monorepoOf());

const settingsWith = (...overrides: readonly CommandOverride[]): TurboSettings =>
  ({ futureFlags: [], overrides, runsUnder: [], tasks: [] });

const overrideOf = (): CommandOverride => ({
  command: ['cargo', build.packageName()],
  package: build.packageName(),
  task: 'lint',
});

describe.concurrent('generateTurboJson (command overrides)', () => {
  it('declares an override under its package with its command, cached', ({ expect }) => {
    const override = overrideOf();

    const result = generateTurboJson(leaflessDiscovery(), settingsWith(override));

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
      tasks: [{ aggregate: 'lint', name: toolTask }],
    };

    const result = generateTurboJson(leaflessDiscovery(), settings);

    expect(result.tasks[`${override.package}#lint`]).toHaveProperty('dependsOn', [toolTask]);
  });

  it('adds its extra dependencies after the task\'s own', ({ expect }) => {
    const toolTask = build.packageName();
    const override = { ...overrideOf(), extraDependsOn: ['^lint'] };
    const settings: TurboSettings = {
      ...settingsWith(override),
      runsUnder: ['lint'],
      tasks: [{ aggregate: 'lint', name: toolTask }],
    };

    const result = generateTurboJson(leaflessDiscovery(), settings);

    expect(result.tasks[`${override.package}#lint`])
      .toHaveProperty('dependsOn', [toolTask, '^lint']);
  });

  it('declares the outputs an override leaves', ({ expect }) => {
    const outputs = [`$TURBO_ROOT$/target/release/${build.packageName()}`];
    const override = { ...overrideOf(), outputs };

    const result = generateTurboJson(leaflessDiscovery(), settingsWith(override));

    expect(result.tasks[`${override.package}#lint`]).toHaveProperty('outputs', outputs);
  });

  it('turns on task commands for an override', ({ expect }) => {
    const result = generateTurboJson(leaflessDiscovery(), settingsWith(overrideOf()));

    expect(result.futureFlags).toStrictEqual({ experimentalTaskCommand: true });
  });
});

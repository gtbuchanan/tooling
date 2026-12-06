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

  it('turns on task commands for an override', ({ expect }) => {
    const result = generateTurboJson(leaflessDiscovery(), settingsWith(overrideOf()));

    expect(result.futureFlags).toStrictEqual({ experimentalTaskCommand: true });
  });
});

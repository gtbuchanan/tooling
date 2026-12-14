import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { ToolTask, TurboSettings } from '#src/tasks/toolchain.js';
import { generateTurboJson } from '#src/toolchains/turbo/turbo-config.js';
import { makeDiscovery, monorepoOf } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

// A monorepo whose packages no leaf applies to
const leaflessDiscovery = (): WorkspaceDiscovery => makeDiscovery(monorepoOf());

const settingsWith = (...tasks: readonly ToolTask[]): TurboSettings =>
  ({ futureFlags: [], overrides: [], runsUnder: [], tasks });

describe.concurrent('generateTurboJson (tool tasks)', () => {
  it('declares a tool task, cached', ({ expect }) => {
    const name = build.packageName();

    const settings = settingsWith({ aggregates: ['check'], name });
    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks[name]).toStrictEqual({ cache: true });
  });

  it('makes a tool task a member of its aggregate', ({ expect }) => {
    const name = build.packageName();

    const settings = settingsWith({ aggregates: ['check'], name });
    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['check']).toStrictEqual({ dependsOn: [name] });
  });

  it('makes a tool task a member of each aggregate it names', ({ expect }) => {
    const name = build.packageName();

    const settings = settingsWith({ aggregates: ['check', 'coverage:merge'], name });
    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['coverage:merge']).toHaveProperty('dependsOn', [name]);
  });

  // Both literals are names the generator already declares, which is what it rejects
  it.for(['lint:eslint', 'lint'])('rejects a tool task named %s', (name, { expect }) => {
    const settings = settingsWith({ aggregates: ['check'], name });

    expect(() => generateTurboJson(turboContext(leaflessDiscovery(), settings)))
      .toThrow(`'${name}'`);
  });

  it('makes a tool task under build a member of build', ({ expect }) => {
    const name = build.packageName();

    const settings = settingsWith({ aggregates: ['build'], name });
    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['build']).toStrictEqual({ dependsOn: [name] });
  });
});

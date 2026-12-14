import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { TurboSettings } from '#src/tasks/toolchain.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { generateTurboJson } from '#src/toolchains/turbo/turbo-config.js';
import { cargoRoot, makeDiscovery, makePackage, monorepoOf } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

const noSettings: TurboSettings = { futureFlags: [], overrides: [], runsUnder: [], tasks: [] };

const eslintDiscovery = (): WorkspaceDiscovery =>
  makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

// A monorepo whose packages no leaf applies to
const leaflessDiscovery = (): WorkspaceDiscovery => makeDiscovery(monorepoOf());

describe.concurrent('generateTurboJson (toolchain settings)', () => {
  it('turns on each future flag a toolchain asks for', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, futureFlags: ['experimentalCargoWorkspaces'] };

    const result = generateTurboJson(turboContext(eslintDiscovery(), settings));

    expect(result.futureFlags).toStrictEqual({ experimentalCargoWorkspaces: true });
  });

  it('omits futureFlags when no toolchain asks for one', ({ expect }) => {
    const result = generateTurboJson(turboContext(eslintDiscovery(), noSettings));

    expect(result).not.toHaveProperty('futureFlags');
  });

  it('takes the registered toolchains\' settings by default', ({ expect }) => {
    const packages = [makePackage({ capabilities: new Set([eslint]) })];
    const discovery = makeDiscovery(packages, cargoRoot());

    const result = generateTurboJson(turboContext(discovery));

    expect(result.futureFlags).toStrictEqual({ experimentalCargoWorkspaces: true });
  });

  it('caches an aggregate a toolchain runs under', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, runsUnder: ['lint'] };

    const result = generateTurboJson(turboContext(eslintDiscovery(), settings));

    expect(result.tasks['lint']).toStrictEqual({ cache: true, dependsOn: ['lint:eslint'] });
  });

  it('declares an aggregate a toolchain runs under that no leaf feeds', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, runsUnder: ['lint'] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['lint']).toStrictEqual({ cache: true });
  });

  it('makes check wait on a lint only a toolchain runs under', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, runsUnder: ['check', 'lint'] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['check']).toStrictEqual({ cache: true, dependsOn: ['lint'] });
  });

  it('makes build:ci wait on a check only a toolchain runs under', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, runsUnder: ['check', 'lint'] };

    const result = generateTurboJson(turboContext(leaflessDiscovery(), settings));

    expect(result.tasks['build:ci']).toStrictEqual({ dependsOn: ['check'] });
  });
});

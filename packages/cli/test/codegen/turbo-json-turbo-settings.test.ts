import { describe, it } from 'vitest';
import { generateTurboJson } from '#src/codegen/turbo-config.js';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { TurboSettings } from '#src/tasks/toolchain.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const noSettings: TurboSettings = { cached: [], futureFlags: [] };

const eslintDiscovery = (): WorkspaceDiscovery =>
  makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

describe.concurrent('generateTurboJson (toolchain settings)', () => {
  it('turns on each future flag a toolchain asks for', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, futureFlags: ['experimentalCargoWorkspaces'] };

    const result = generateTurboJson(eslintDiscovery(), settings);

    expect(result.futureFlags).toStrictEqual({ experimentalCargoWorkspaces: true });
  });

  it('omits futureFlags when no toolchain asks for one', ({ expect }) => {
    const result = generateTurboJson(eslintDiscovery(), noSettings);

    expect(result).not.toHaveProperty('futureFlags');
  });

  it('caches a declared task a toolchain asks to cache', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, cached: ['lint'] };

    const result = generateTurboJson(eslintDiscovery(), settings);

    expect(result.tasks['lint']).toStrictEqual({ cache: true, dependsOn: ['lint:eslint'] });
  });

  it('takes the registered toolchains\' settings by default', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage({ capabilities: new Set([eslint]) })],
      { capabilities: new Set([cargoWorkspace]) },
    );

    const result = generateTurboJson(discovery);

    expect(result.futureFlags).toStrictEqual({ experimentalCargoWorkspaces: true });
  });

  it('leaves undeclared a task a toolchain asks to cache', ({ expect }) => {
    const settings: TurboSettings = { ...noSettings, cached: ['test:cargo:fast'] };

    const result = generateTurboJson(eslintDiscovery(), settings);

    expect(result.tasks).not.toHaveProperty('test:cargo:fast');
  });
});

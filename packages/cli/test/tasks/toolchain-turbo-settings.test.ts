import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { type Toolchain, toolchainTurboSettings } from '#src/tasks/toolchain.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

describe.concurrent(toolchainTurboSettings, () => {
  it('collects every toolchain\'s future flags once each', ({ expect }) => {
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ futureFlags: ['experimentalCargoWorkspaces'] }) },
      { registrations: [] },
      { registrations: [], turbo: () => ({ futureFlags: ['experimentalCargoWorkspaces'] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.futureFlags).toStrictEqual(['experimentalCargoWorkspaces']);
  });

  it('collects every toolchain\'s aggregates once each, in name order', ({ expect }) => {
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ runsUnder: ['lint', 'check'] }) },
      { registrations: [], turbo: () => ({ runsUnder: ['check'] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.runsUnder).toStrictEqual(['check', 'lint']);
  });

  it('hands each toolchain the workspace', ({ expect }) => {
    const discovery = makeDiscovery([makePackage()]);
    const seen: WorkspaceDiscovery[] = [];
    const toolchains: readonly Toolchain[] = [{
      registrations: [],
      turbo: (given) => {
        seen.push(given);
        return {};
      },
    }];

    toolchainTurboSettings(toolchains, discovery);

    expect(seen).toStrictEqual([discovery]);
  });
});

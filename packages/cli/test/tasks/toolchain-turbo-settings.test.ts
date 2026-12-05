import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { type ToolTask, type Toolchain, toolchainTurboSettings } from '#src/tasks/toolchain.js';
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

  it('collects every toolchain\'s tasks in registry order', ({ expect }) => {
    const first: ToolTask = { aggregate: 'check', name: build.packageName() };
    const second: ToolTask = { aggregate: 'test:slow', name: build.packageName() };
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ tasks: [second] }) },
      { registrations: [], turbo: () => ({ tasks: [first] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.tasks).toStrictEqual([second, first]);
  });

  it('collects a task two toolchains name alike once', ({ expect }) => {
    const task: ToolTask = { aggregate: 'check', name: build.packageName() };
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ tasks: [task] }) },
      { registrations: [], turbo: () => ({ tasks: [{ ...task }] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.tasks).toStrictEqual([task]);
  });

  it('rejects one task name under two aggregates', ({ expect }) => {
    const name = build.packageName();
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ tasks: [{ aggregate: 'check', name }] }) },
      { registrations: [], turbo: () => ({ tasks: [{ aggregate: 'build', name }] }) },
    ];

    expect(() => toolchainTurboSettings(toolchains, makeDiscovery([makePackage()])))
      .toThrow(`'${name}'`);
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

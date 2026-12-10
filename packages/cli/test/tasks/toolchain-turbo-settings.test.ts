import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import {
  type CommandOverride,
  type ToolTask,
  type Toolchain,
  toolchainTurboSettings,
} from '#src/tasks/toolchain.js';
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
    const first: ToolTask = { aggregates: ['check'], name: build.packageName() };
    const second: ToolTask = { aggregates: ['test:slow'], name: build.packageName() };
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ tasks: [second] }) },
      { registrations: [], turbo: () => ({ tasks: [first] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.tasks).toStrictEqual([second, first]);
  });

  it('collects a task two toolchains name alike once', ({ expect }) => {
    const task: ToolTask = { aggregates: ['check'], name: build.packageName() };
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
      { registrations: [], turbo: () => ({ tasks: [{ aggregates: ['check'], name }] }) },
      { registrations: [], turbo: () => ({ tasks: [{ aggregates: ['build'], name }] }) },
    ];

    expect(() => toolchainTurboSettings(toolchains, makeDiscovery([makePackage()])))
      .toThrow(`'${name}'`);
  });

  it('collects every toolchain\'s command overrides in registry order', ({ expect }) => {
    const first: CommandOverride = {
      command: [build.packageName()],
      package: build.packageName(),
      task: 'lint',
    };
    const second: CommandOverride = { ...first, task: 'check' };
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ overrides: [second] }) },
      { registrations: [], turbo: () => ({ overrides: [first] }) },
    ];

    const settings = toolchainTurboSettings(toolchains, makeDiscovery([makePackage()]));

    expect(settings.overrides).toStrictEqual([second, first]);
  });

  // turbo.json holds one entry per key, so the last override would silently win
  it('rejects two overrides of one task in one package', ({ expect }) => {
    const override: CommandOverride = {
      command: [build.packageName()],
      package: build.packageName(),
      task: 'lint',
    };
    const toolchains: readonly Toolchain[] = [
      { registrations: [], turbo: () => ({ overrides: [override] }) },
      { registrations: [], turbo: () => ({ overrides: [{ ...override, command: ['other'] }] }) },
    ];

    expect(() => toolchainTurboSettings(toolchains, makeDiscovery([makePackage()])))
      .toThrow(`'${override.package}#lint'`);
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

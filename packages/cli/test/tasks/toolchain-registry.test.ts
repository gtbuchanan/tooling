import * as v from 'valibot';
import { describe, it } from 'vitest';
import type { Capability } from '#src/core/capability.js';
import type { Probe } from '#src/core/probe.js';
import { type Toolchain, toolchainCapabilities, toolchainProbes } from '#src/tasks/toolchain.js';

const makeCapability = (name: string): Capability => ({ detect: () => true, name });

const makeProbe = (name: string): Probe<string> => ({
  collect: () => name,
  name,
  schema: v.string(),
});

describe.concurrent(toolchainCapabilities, () => {
  it('collects every toolchain\'s capabilities, in registry order', ({ expect }) => {
    const first = makeCapability('first');
    const second = makeCapability('second');
    const third = makeCapability('third');
    const toolchains: readonly Toolchain[] = [
      { detects: [first, second], registrations: [] },
      { registrations: [] },
      { detects: [third], registrations: [] },
    ];

    expect(toolchainCapabilities(toolchains)).toStrictEqual([first, second, third]);
  });
});

describe.concurrent(toolchainProbes, () => {
  it('collects every toolchain\'s probes, in registry order', ({ expect }) => {
    const first = makeProbe('first');
    const second = makeProbe('second');
    const third = makeProbe('third');
    const toolchains: readonly Toolchain[] = [
      { probes: [first, second], registrations: [] },
      { registrations: [] },
      { probes: [third], registrations: [] },
    ];

    expect(toolchainProbes(toolchains)).toStrictEqual([first, second, third]);
  });
});

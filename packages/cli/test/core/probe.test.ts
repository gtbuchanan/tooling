import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import type { Capability } from '#src/core/capability.js';
import { type Probe, type ProbeSource, collectProbes, readProbe } from '#src/core/probe.js';

const makeCapability = (name: string): Capability => ({ detect: () => true, name });

// A probe that collects `value` wherever it runs
const probeOf = (value: string): Probe<string> => ({
  collect: () => value,
  name: build.packageName(),
  schema: v.string(),
});

const sourceOf = (dir: string): ProbeSource => ({ capabilities: new Set(), dir, miseFiles: [] });

describe.concurrent(collectProbes, () => {
  it('records each probe\'s result under the probe', async ({ expect }) => {
    const [firstValue, secondValue] = [build.packageName(), build.packageName()];
    const first = probeOf(firstValue);
    const second = probeOf(secondValue);

    const results = await collectProbes([first, second], sourceOf(build.packageName()));

    expect(results).toStrictEqual(new Map<Probe<unknown>, unknown>([
      [first, firstValue],
      [second, secondValue],
    ]));
  });

  it('collects from the root directory and capabilities given', async ({ expect }) => {
    const source = {
      capabilities: new Set([makeCapability('held')]),
      dir: build.packageName(),
      miseFiles: [],
    };
    const probe: Probe<ProbeSource> = {
      collect: received => received,
      name: build.packageName(),
      schema: v.custom<ProbeSource>(() => true),
    };

    const results = await collectProbes([probe], source);

    expect(results.get(probe)).toBe(source);
  });

  // A probe reading files through an asynchronous API hands back a promise
  it('records what a probe\'s promise resolves to', async ({ expect }) => {
    const value = build.packageName();
    const probe: Probe<string> = {
      collect: () => Promise.resolve(value),
      name: build.packageName(),
      schema: v.string(),
    };

    const results = await collectProbes([probe], sourceOf(build.packageName()));

    expect(results.get(probe)).toBe(value);
  });
});

describe.concurrent(readProbe, () => {
  it('reads back the result a probe collected', ({ expect }) => {
    const value = build.packageName();
    const probe = probeOf(build.packageName());

    expect(readProbe(new Map([[probe, value]]), probe)).toBe(value);
  });

  // A result reaches the reader untyped, so the schema is what vouches for it
  it('rejects a result the probe\'s schema refuses', ({ expect }) => {
    const probe = probeOf(build.packageName());

    expect(() => readProbe(new Map([[probe, 42]]), probe)).toThrow(v.ValiError);
  });

  // Reading a probe discovery never ran is a wiring mistake, not an empty result
  it('throws for a probe that was never collected', ({ expect }) => {
    const probe = probeOf(build.packageName());

    expect(() => readProbe(new Map(), probe)).toThrow(`Probe '${probe.name}' was not collected`);
  });
});

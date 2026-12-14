import * as v from 'valibot';
import type { Capability } from '#src/core/capability.js';

/**
 * What a probe collects from: the workspace root and the capabilities that
 * hold there, so a probe can skip a root its tool has nothing in.
 */
export interface ProbeSource {
  readonly capabilities: ReadonlySet<Capability>;
  readonly dir: string;
  /**
   * The mise config and lockfiles present at the root, as discovery lists
   * them, so a probe running mise can skip a root without its config.
   */
  readonly miseFiles: readonly string[];
}

/**
 * Something a toolchain learns about the workspace root that no file listing
 * shows, such as what a tool of its reports, collected once by discovery.
 * Its result travels in the discovery untyped, beside every other probe's,
 * so `schema` is what reads it back.
 */
export interface Probe<T> {
  /**
   * Collects the result, or a promise of it, as a probe that reads files
   * through an asynchronous API returns.
   */
  readonly collect: (source: ProbeSource) => Promise<T> | T;
  readonly name: string;
  readonly schema: v.GenericSchema<unknown, T>;
}

/**
 * Each probe's result, keyed by the probe that collected it.
 */
export type ProbeResults = ReadonlyMap<Probe<unknown>, unknown>;

/**
 * Collects every probe's result from `source`, all at once.
 */
export const collectProbes = async (
  probes: readonly Probe<unknown>[],
  source: ProbeSource,
): Promise<ProbeResults> => new Map(await Promise.all(probes.map(
  async (probe): Promise<readonly [Probe<unknown>, unknown]> =>
    [probe, await probe.collect(source)],
)));

/**
 * The result `probe` collected, parsed by its schema. Throws where discovery
 * never ran the probe, which means it was left out of the probes discovery
 * was given rather than that it found nothing.
 */
export const readProbe = <T>(results: ProbeResults, probe: Probe<T>): T => {
  if (!results.has(probe)) {
    throw new Error(`Probe '${probe.name}' was not collected`);
  }

  return v.parse(probe.schema, results.get(probe));
};

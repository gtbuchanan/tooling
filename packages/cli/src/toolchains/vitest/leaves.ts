import { Aggregate } from '#src/tasks/aggregates.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import { type Need, sourceNeeds } from '#src/tasks/needs.js';
import { packNpmLeaf } from '#src/toolchains/npm/leaves.js';
import { compileTsLeaf } from '#src/toolchains/typescript/leaves.js';
import { vitestE2e, vitestTests } from '#src/toolchains/vitest/capabilities.js';
import {
  blobFile,
  coverageDir,
  lcovReport,
  mergeBlobDir,
} from '#src/toolchains/vitest/paths.js';

/*
 * Unlike compile inputs, test inputs can't be resolved from vitest config —
 * vitest configs are executable TypeScript, not statically parseable.
 * Broadening beyond test directories is intentional: tests import source.
 */
const testInputs = [
  'bin/**',
  'src/**',
  'test/**',
  'scripts/**',
  'vitest.config.*',
  '!vitest.config.e2e.*',
];

/*
 * `^compile` rather than `^compile:ts`: the aggregate covers every compile
 * flavour a dependency might publish from (`compile:skills` today), where the
 * leaf names one toolchain. It still resolves to a no-op for a dependency that
 * compiles nothing.
 */
const unitTestNeeds = (graph: TaskGraph): readonly Need[] => [
  ...(graph.applies(compileTsLeaf.name)
    ? [{ kind: 'task', name: Aggregate.compile, scope: 'dependencies' } satisfies Need]
    : []),
  ...sourceNeeds,
];

/**
 * Vitest over the source tests not tagged `slow`.
 */
export const testVitestFastLeaf: Leaf = {
  aggregate: Aggregate.check,
  appliesTo: pkg => pkg.capabilities.has(vitestTests),
  name: 'test:vitest:fast',
  needs: unitTestNeeds,
  reports: [lcovReport(coverageDir.fast)],
  task: () => ({
    inputs: testInputs,
    outputs: [`${coverageDir.fast}/**`, blobFile.fast],
  }),
};

/**
 * Vitest over the source tests tagged `slow`.
 */
export const testVitestSlowLeaf: Leaf = {
  aggregate: Aggregate.testSlow,
  appliesTo: pkg => pkg.capabilities.has(vitestTests),
  name: 'test:vitest:slow',
  needs: unitTestNeeds,
  reports: [lcovReport(coverageDir.slow)],
  task: () => ({
    inputs: testInputs,
    outputs: [`${coverageDir.slow}/**`, blobFile.slow],
  }),
};

/**
 * Merges the fast and slow coverage reports into one.
 */
export const coverageVitestMergeLeaf: Leaf = {
  aggregate: Aggregate.coverageMerge,
  appliesTo: pkg => pkg.capabilities.has(vitestTests),
  name: 'coverage:vitest:merge',
  needs: () => [
    { kind: 'task', name: testVitestFastLeaf.name, scope: 'self' },
    { kind: 'task', name: testVitestSlowLeaf.name, scope: 'self' },
  ],
  reports: [lcovReport(coverageDir.merged)],
  task: () => ({
    inputs: [`${mergeBlobDir}/blob-*.json`],
    outputs: [`${coverageDir.merged}/**`],
  }),
};

/**
 * Vitest over the end-to-end tests, against the packed tarballs.
 *
 * E2E tests read packed tarballs, but their own sources import fixture
 * helpers from source-only workspace packages, so they need those packages'
 * sources and codegen too: `^pack` orders no source-only dependency.
 * `^pack` looks like it already covers that — a dependency with no
 * `pack:npm` script leaves `pack` scriptless and inputs-less, so it hashes
 * the whole package exactly as `transit` does — but that is incidental: it
 * reaches direct dependencies only, and resolves to nothing at all when the
 * workspace packs nothing.
 */
export const testVitestE2eLeaf: Leaf = {
  aggregate: Aggregate.testE2e,
  appliesTo: pkg => pkg.capabilities.has(vitestE2e),
  name: 'test:vitest:e2e',
  needs: graph => [
    ...(graph.applies(packNpmLeaf.name)
      ? [
          { kind: 'task', name: Aggregate.pack, scope: 'self' } satisfies Need,
          { kind: 'task', name: Aggregate.pack, scope: 'dependencies' } satisfies Need,
        ]
      : []),
    ...sourceNeeds,
  ],
  task: () => ({
    inputs: ['e2e/**', 'vitest.config.e2e.*'],
    outputs: [blobFile.e2e],
  }),
};

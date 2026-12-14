import {
  buildOutDir,
  outDirGlob,
  packNpmOutDirEntries,
  skillsOutDirEntry,
} from '#src/core/dist-source.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import type { Need } from '#src/tasks/needs.js';
import { toTurboGlobs } from '#src/tasks/turbo-globs.js';
import type { TurboTask } from '#src/tasks/turbo-task.js';
import { published } from '#src/toolchains/npm/capabilities.js';
import { deploySkillsLeaf } from '#src/toolchains/skills/leaves.js';
import { typescript, typescriptSources } from '#src/toolchains/typescript/capabilities.js';
import { buildInclude, typeCheckInclude } from '#src/toolchains/typescript/layout.js';

/**
 * What a task reading its own package's sources and its dependencies' needs.
 * Generated files are usually gitignored, so an import of a dependency's
 * generated module races the codegen writing it unless ordered, and an edit
 * to any dependency's sources makes the task stale.
 */
export const sourceNeeds: readonly Need[] = [
  { kind: 'codegen', scope: 'self' },
  { kind: 'codegen', scope: 'dependencies' },
  { kind: 'dependency-sources' },
];

/**
 * `tsc --noEmit` over the package's `include`.
 */
export const typecheckTsLeaf: Leaf = {
  aggregate: Aggregate.typecheck,
  appliesTo: pkg => pkg.capabilities.has(typescript),
  name: 'typecheck:ts',
  needs: () => sourceNeeds,
  /*
   * The root's own type check. Like `//#lint:eslint` it needs its workspace
   * dependencies' sources and codegen, which turbo resolves through the root
   * manifest's workspace dependencies, so an edit to a package the root
   * consumes reaches its hash. Nothing is lost on the
   * artifact side — workspace packages export TypeScript source in-workspace,
   * so the root type-checks against sources without waiting on a compile.
   *
   * The inputs need no `$TURBO_ROOT$` prefix (a root task already runs there)
   * and no package-glob subtraction: `toTurboGlobs` expands `*` and `.*` to
   * root-level file patterns rather than recursive ones, and the named
   * directories are the root's own.
   *
   * Gated on the root's `typescriptSources` rather than its `typescript`:
   * `gtb sync` writes a root `tsconfig.json` unconditionally, so the latter
   * holds at every synced root, and a task gated on it would run tsc over a
   * root with nothing to check — TS18003, an error rather than a no-op.
   */
  root: {
    appliesTo: discovery => discovery.root.capabilities.has(typescriptSources),
    needs: () => sourceNeeds,
    task: () => ({
      inputs: [
        'tsconfig.base.json',
        ...typeCheckInclude.flatMap(toTurboGlobs),
        'tsconfig.json',
        'tsconfig.*.json',
      ],
      outputs: [],
    }),
  },
  task: () => ({
    inputs: [
      '$TURBO_ROOT$/tsconfig.base.json',
      ...typeCheckInclude.flatMap(toTurboGlobs),
      'tsconfig.json',
      'tsconfig.*.json',
    ],
    outputs: [],
  }),
};

/*
 * The compiled tree is everything in the output directory the sibling tasks
 * don't write. Subtracting theirs keeps each task's cache entry to what it
 * produced: a shared file captured here would be restored on a compile
 * hit, replaying whatever the entry was written with — a stamped manifest
 * carrying a stale version, for instance.
 */
const compileOutputs = (graph: TaskGraph): readonly string[] => [
  `${buildOutDir}/**`,
  ...packNpmOutDirEntries.map(entry => `!${outDirGlob(entry)}`),
  ...(graph.applies(deploySkillsLeaf.name) ? [`!${outDirGlob(skillsOutDirEntry)}/**`] : []),
];

/**
 * What a compile of the package's build sources needs. Shared by `compile:ts`
 * and every leaf superseding it, like {@link compileTask}.
 *
 * It waits on the `compile` aggregate of its dependencies rather than on
 * `compile:ts`, which a dependency compiled by a superseding leaf declares
 * none of.
 */
export const compileNeeds: readonly Need[] = [
  { kind: 'task', name: Aggregate.compile, scope: 'dependencies' },
  { kind: 'codegen', scope: 'self' },
  { kind: 'codegen', scope: 'dependencies' },
];

/**
 * A compile of the package's build sources into the build output directory:
 * what tsc reads, plus whatever config the compiler reads of its own.
 * Shared by `compile:ts` and every leaf superseding it, so whichever applies
 * hashes the same sources and owns the same outputs.
 */
export const compileTask = (graph: TaskGraph, configInputs: readonly string[]): TurboTask => ({
  inputs: [
    '$TURBO_ROOT$/tsconfig.base.json',
    '$TURBO_ROOT$/tsconfig.build.json',
    ...buildInclude.flatMap(toTurboGlobs),
    'tsconfig.build.json',
    ...configInputs,
  ],
  outputs: compileOutputs(graph),
});

/**
 * `tsc -p tsconfig.build.json` into the build output directory.
 */
export const compileTsLeaf: Leaf = {
  aggregate: Aggregate.compile,
  appliesTo: pkg => pkg.capabilities.has(published),
  name: 'compile:ts',
  needs: () => compileNeeds,
  task: graph => compileTask(graph, []),
};

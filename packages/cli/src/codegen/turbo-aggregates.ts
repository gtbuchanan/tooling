import { Aggregate, type AggregateName } from '#src/tasks/aggregates.js';
import { workspaceGenerateScripts } from '#src/tasks/generate-scripts.js';
import type { TaskGraph } from '#src/tasks/leaf.js';
import type { TurboSettings } from '#src/tasks/toolchain.js';
import { type TurboTask, isRootTaskKey, rootTaskKey, topo } from '#src/tasks/turbo-task.js';

/**
 * A turbo.json task entry: its key and its definition.
 */
export type TaskEntry = readonly [string, TurboTask];

/*
 * `generate:*` scripts are author-owned codegen. Discovery finds the names,
 * but nothing in the manifest says what a script writes, so gtb cannot
 * declare `outputs` for one — and an outputs-less task caches logs only, so a
 * cache hit replays them, skips the run, and restores nothing. The generated
 * files then never appear and every downstream task happily reads whatever is
 * on disk (or nothing).
 *
 * Monorepos therefore push the leaves down to the packages, using the seam
 * turbo provides for exactly this: each package declares `generate` plus its
 * own leaves — with real inputs and outputs — in a package configuration
 * (`packages/<pkg>/turbo.json` extending `//`). Only the package knows what
 * its codegen emits. A package that skips the wiring silently never
 * generates, so `gtb verify` asserts it (see `checkGenerateConfigs`).
 *
 * The root aggregate names no leaves, only `^generate`, so a package with no
 * codegen of its own still orders its consumers behind its dependencies'.
 * A package configuration's `dependsOn` replaces the root's, so verify also
 * asserts each one keeps it through `$TURBO_EXTENDS$`.
 *
 * Single-package repos get no such seam — turbo supports package
 * configurations only for workspace packages, and the lone turbo.json is
 * sync-owned — so the leaves are declared here and opted out of caching.
 * Uncached codegen always runs, which is slower than a cache hit but never
 * silently absent.
 */

const generateTasks = ({ discovery }: TaskGraph): readonly TaskEntry[] => {
  const scripts = workspaceGenerateScripts(discovery);
  if (scripts.length === 0) {
    return [];
  }
  if (discovery.isMonorepo) {
    return [[Aggregate.generate, { dependsOn: [topo(Aggregate.generate)] }]];
  }

  return [
    [Aggregate.generate, { dependsOn: scripts }],
    ...scripts.map((script): TaskEntry => [script, { cache: false }]),
  ];
};

/*
 * Turbo folds a workspace dependency's sources into a consumer's hash only
 * through a task edge. `typecheck:ts`, `lint:eslint`, and the vitest tasks read
 * a dependency as source rather than as a build artifact, so they have no
 * artifact task to gate on and would replay a cached pass after that dependency
 * changed. `^compile:ts` covers only dependencies that actually compile; a
 * source-only package (test fixtures, shared helpers) declares no such script
 * and propagates nothing.
 *
 * `transit` is turbo's seam for that: a scriptless node whose only edge is
 * `^transit`. It declares no `inputs`, so turbo hashes the whole package, and
 * it runs nothing, so nothing serializes — depending on it simply pulls every
 * transitive workspace dependency's file hashes into the consumer's task hash.
 *
 * The root's lint and type-check tasks reach it too, through `^transit`.
 *
 * Emitted only when something references it, so a workspace with none of
 * these tasks doesn't carry a dangling node.
 */

const transitNode = (leafEntries: readonly TaskEntry[]): readonly TaskEntry[] => {
  const references = new Set<string>([Aggregate.transit, topo(Aggregate.transit)]);
  const isReferenced = leafEntries.some(([, task]) =>
    task.dependsOn?.some(dep => references.has(dep)) ?? false);

  return isReferenced ? [[Aggregate.transit, { dependsOn: [topo(Aggregate.transit)] }]] : [];
};

/**
 * What the toolchains' own tools add to the aggregates: those they run
 * under, and the tasks turbo runs for them under names of their own.
 */
export type ToolSettings = Pick<TurboSettings, 'runsUnder' | 'tasks'>;

/*
 * One set of aggregates: the packages' or the root's. `keyOf` names an
 * aggregate in that scope, `membersOf` lists its leaves there, and
 * `runsUnder` the aggregates a toolchain's own tool supplies the command for.
 */
interface AggregateScope {
  readonly keyOf: (name: string) => string;
  readonly membersOf: (name: AggregateName) => readonly string[];
  readonly runsUnder: readonly AggregateName[];
}

/*
 * An aggregate is declared only where it has members, since a dependsOn
 * naming a task the graph does not declare fails the run, or where a
 * toolchain's own tool runs under it, since turbo supplies that task's
 * command in place of a member.
 */
const scopeAggregates = ({ keyOf, membersOf, runsUnder }: AggregateScope): readonly TaskEntry[] => {
  const aggregate = (name: string, members: readonly string[]): readonly TaskEntry[] =>
    members.length > 0 ? [[keyOf(name), { dependsOn: members }]] : [];
  const leafAggregate = (name: AggregateName, members: readonly string[]): readonly TaskEntry[] => {
    if (members.length > 0) {
      return aggregate(name, members);
    }

    return runsUnder.includes(name) ? [[keyOf(name), {}]] : [];
  };
  const leafAggregates = (names: readonly AggregateName[]): readonly TaskEntry[] =>
    names.flatMap(name => leafAggregate(name, membersOf(name)));
  const declared = (entries: readonly TaskEntry[], names: readonly string[]): readonly string[] =>
    names.map(keyOf).filter(key => entries.some(([entryKey]) => entryKey === key));

  const kinds = leafAggregates([
    Aggregate.typecheck,
    Aggregate.compile,
    Aggregate.pack,
    Aggregate.lint,
  ]);
  const check = leafAggregate(Aggregate.check, [
    ...declared(kinds, [Aggregate.typecheck, Aggregate.lint]),
    ...membersOf(Aggregate.check),
  ]);
  const tests = leafAggregates([
    Aggregate.testSlow,
    Aggregate.testE2e,
    Aggregate.coverageMerge,
  ]);
  const ciDeps = declared(
    [...check, ...kinds],
    [Aggregate.check, Aggregate.compile, Aggregate.pack],
  );

  return [
    ...kinds,
    ...check,
    ...tests,
    ...aggregate(Aggregate.buildCi, ciDeps),
    ...aggregate(Aggregate.build, [
      ...ciDeps,
      ...declared(tests, [Aggregate.testSlow, Aggregate.testE2e]),
      ...membersOf(Aggregate.build),
    ]),
  ];
};

/*
 * Turbo applies an aggregate's definition to every package, so a root task
 * listed in one would become a dependency of each package's copy. Every root
 * file would then salt the hash of every package's `lint`, `check` and
 * `build`, and a root lint failure would fail each package's build. The
 * root's leaves therefore roll up through `//#` aggregates of their own,
 * which `turbo run <aggregate>` reaches beside the packages' copies but a
 * filtered run or a package's own task never does.
 *
 * Toolchains' own tools run only in packages, so they join the packages'
 * scope alone.
 */
const packageScope = (graph: TaskGraph, { runsUnder, tasks }: ToolSettings): AggregateScope => ({
  keyOf: name => name,
  membersOf: name => [
    ...graph.membersOf(name).filter(key => !isRootTaskKey(key)),
    ...tasks.filter(task => task.aggregates.includes(name)).map(task => task.name),
  ],
  runsUnder,
});

const rootScope = (graph: TaskGraph): AggregateScope => ({
  keyOf: rootTaskKey,
  membersOf: name => graph.membersOf(name).filter(isRootTaskKey),
  runsUnder: [],
});

/**
 * The root's own aggregate tasks, keyed `//#<aggregate>`. Empty where the
 * root runs no leaves, as in a single-package repo, whose root is the package.
 */
export const rootAggregateTasks = (graph: TaskGraph): readonly TaskEntry[] =>
  scopeAggregates(rootScope(graph));

/**
 * The aggregate tasks, and the `generate` and `transit` nodes, for the
 * leaf tasks the workspace declares and the toolchains' own tools.
 */
export const aggregateTasks = (
  graph: TaskGraph,
  leafEntries: readonly TaskEntry[],
  tools: ToolSettings,
): readonly TaskEntry[] => [
  ...generateTasks(graph),
  ...transitNode(leafEntries),
  ...scopeAggregates(packageScope(graph, tools)),
  ...rootAggregateTasks(graph),
];

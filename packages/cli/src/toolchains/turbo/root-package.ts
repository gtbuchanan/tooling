import type { TaskEntry } from '#src/toolchains/turbo/aggregates.js';
import { type TurboTask, rootTaskKey } from '#src/toolchains/turbo/task.js';

const isTopological = (name: string): boolean => name.startsWith('^');

/*
 * What the root runs: its leaves, then each declared task an edge of theirs
 * names, as `transit` and `generate` are, then each aggregate with a member
 * the root runs. A toolchain's own task runs in the packages alone, so it
 * never joins, even behind an aggregate a leaf needs, as `pack` is an e2e
 * test's.
 */
const rootRunNames = (
  declared: readonly TaskEntry[],
  leafNames: readonly string[],
  toolNames: readonly string[],
): ReadonlySet<string> => {
  const tools = new Set(toolNames);
  const byName = new Map(declared.filter(([name]) => !tools.has(name)));
  const edgesOf = (name: string): readonly string[] =>
    (byName.get(name)?.dependsOn ?? []).filter(edge => !isTopological(edge));
  const untilStable = (
    grow: (names: ReadonlySet<string>) => readonly string[],
  ): (names: ReadonlySet<string>) => ReadonlySet<string> => {
    const step = (names: ReadonlySet<string>): ReadonlySet<string> => {
      const next = new Set([...names, ...grow(names)]);

      return next.size === names.size ? names : step(next);
    };

    return step;
  };
  const withEdges = untilStable(names =>
    [...names].flatMap(edgesOf).filter(name => byName.has(name)));
  const withAggregates = untilStable(names => byName.keys()
    .filter(name => edgesOf(name).some(edge => names.has(edge)))
    .toArray());

  const leaves = new Set(leafNames.filter(name => byName.has(name)));

  return withAggregates(withEdges(leaves));
};

const rootEdgeOf = (edge: string): string => (isTopological(edge) ? edge : rootTaskKey(edge));

const rootCopyOf = (task: TurboTask, runs: ReadonlySet<string>): TurboTask => {
  const { dependsOn, ...rest } = task;

  return dependsOn === undefined
    ? rest
    : {
        ...rest,
        dependsOn: dependsOn.filter(edge => isTopological(edge) || runs.has(edge)).map(rootEdgeOf),
      };
};

/**
 * The `//#` copies of the tasks a single-package root runs, for a root turbo
 * treats as a monorepo's.
 * @remarks
 * A future flag discovering packages beyond the JavaScript workspace, as
 * `experimentalCargoWorkspaces` does, makes turbo read the root as `//`, so
 * the bare keys a single-package root's leaves are written under apply only
 * to the discovered packages. Each task the root runs is copied under its
 * `//#` key, its edges to other such tasks pointing at their copies and an
 * aggregate's members narrowed to them. The bare keys stay for the
 * discovered packages, whose toolchain tasks and overrides build on them.
 */
export const rootPackageTasks = (
  declared: readonly TaskEntry[],
  leafNames: readonly string[],
  toolNames: readonly string[],
): readonly TaskEntry[] => {
  const runs = rootRunNames(declared, leafNames, toolNames);

  return declared
    .filter(([name]) => runs.has(name))
    .map(([name, task]): TaskEntry => [rootTaskKey(name), rootCopyOf(task, runs)]);
};

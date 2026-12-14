import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { Leaf, LeafTask, TaskGraph } from '#src/tasks/leaf.js';
import type { LeafSite, Need } from '#src/tasks/needs.js';
import { turboDependsOn } from '#src/tasks/turbo-needs.js';
import { type TurboTask, rootTaskKey } from '#src/tasks/turbo-task.js';

/**
 * The {@link TaskGraph} a discovered workspace answers to, over the leaves given.
 */
export const createTaskGraph = (
  leaves: readonly Leaf[],
  discovery: WorkspaceDiscovery,
): TaskGraph => {
  const leafNamed = (name: string): Leaf => {
    const leaf = leaves.find(candidate => candidate.name === name);
    if (leaf === undefined) {
      throw new Error(`No leaf is registered as '${name}'`);
    }

    return leaf;
  };

  const isApplied = (leaf: Leaf): boolean => discovery.packages.some(pkg => leaf.appliesTo(pkg));
  const isAppliedAtRoot = (leaf: Leaf): boolean =>
    discovery.isMonorepo && (leaf.root?.appliesTo(discovery) ?? false);

  return {
    discovery,
    applies: name => isApplied(leafNamed(name)),
    appliesAtRoot: name => isAppliedAtRoot(leafNamed(name)),
    membersOf: (aggregate) => {
      const members = leaves.filter(leaf => leaf.aggregate === aggregate);

      return [
        ...members.filter(isAppliedAtRoot).map(leaf => rootTaskKey(leaf.name)),
        ...members.filter(isApplied).map(leaf => leaf.name),
      ];
    },
    membersAt: (aggregate, site) => leaves
      .filter(leaf => leaf.aggregate === aggregate)
      .filter(site === 'package' ? isApplied : isAppliedAtRoot)
      .map(leaf => leaf.name),
    withSuperseding: (name) => {
      const leaf = leafNamed(name);

      return leaves
        .filter(candidate =>
          candidate === leaf || (candidate.supersedes?.includes(leaf.name) ?? false))
        .filter(isApplied)
        .map(candidate => candidate.name);
    },
  };
};

/*
 * A leaf declaring needs gets a dependsOn even where they render to nothing,
 * as it did when leaves wrote their edges themselves.
 */
const withNeeds = (
  task: LeafTask,
  needs: ((graph: TaskGraph) => readonly Need[]) | undefined,
  site: LeafSite,
  graph: TaskGraph,
): TurboTask => (needs === undefined
  ? task
  : { ...task, dependsOn: turboDependsOn(needs(graph), site, graph.discovery) });

/**
 * The turbo task a leaf runs in a package, its needs rendered as its dependsOn.
 */
export const leafTurboTask = (leaf: Leaf, graph: TaskGraph): TurboTask =>
  withNeeds(leaf.task(graph), leaf.needs, 'package', graph);

/**
 * The turbo tasks of the leaves applying in the workspace, keyed as turbo.json
 * keys them: a package task under the leaf's name, a root task under its `//#`
 * key.
 */
export const leafTasks = (
  leaves: readonly Leaf[],
  graph: TaskGraph,
): readonly (readonly [string, TurboTask])[] =>
  leaves.flatMap(leaf => [
    ...(graph.applies(leaf.name) ? [[leaf.name, leafTurboTask(leaf, graph)] as const] : []),
    ...(leaf.root !== undefined && graph.appliesAtRoot(leaf.name)
      ? [[
          rootTaskKey(leaf.name),
          withNeeds(leaf.root.task(graph), leaf.root.needs, 'root', graph),
        ] as const]
      : []),
  ]);

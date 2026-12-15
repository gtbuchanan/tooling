import type { Leaf, LeafTask, TaskGraph } from '#src/tasks/leaf.js';
import type { LeafSite, Need } from '#src/tasks/needs.js';
import { turboDependsOn } from '#src/toolchains/turbo/needs.js';
import { type TurboTask, rootTaskKey, turboPath } from '#src/toolchains/turbo/task.js';

// The leaf's task with its paths as turbo writes them
const turboPaths = ({ inputs, outputs, ...task }: LeafTask): TurboTask => ({
  ...task,
  ...(inputs !== undefined && { inputs: inputs.map(turboPath) }),
  ...(outputs !== undefined && { outputs: outputs.map(turboPath) }),
});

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
  ? turboPaths(task)
  : { ...turboPaths(task), dependsOn: turboDependsOn(needs(graph), site, graph.discovery) });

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

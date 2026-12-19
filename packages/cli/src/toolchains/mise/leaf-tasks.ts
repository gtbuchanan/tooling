import { Aggregate } from '#src/tasks/aggregates.js';
import { workspaceGenerateScripts } from '#src/tasks/generate-scripts.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import type { Need } from '#src/tasks/needs.js';
import type { MiseTask } from '#src/toolchains/hk/mise-config.js';

/*
 * The tasks a need on this package renders to, by the names mise runs: a
 * leaf as whichever leaf runs in its place, an aggregate as its members, and
 * codegen as `generate` where a script generates, since mise fails a run on a
 * dependency it can't find where turbo skips one. A single-package repository
 * has no workspace dependencies to reach.
 */
const renderNeed = (need: Need, graph: TaskGraph): readonly string[] => {
  if (need.kind === 'codegen' && need.scope === 'self') {
    return workspaceGenerateScripts(graph.discovery).length > 0 ? [Aggregate.generate] : [];
  }
  if (need.kind !== 'task' || need.scope !== 'self') {
    return [];
  }
  const isLeaf = graph.leaves.some(({ name }) => name === need.name);

  return isLeaf
    ? graph.withSuperseding(need.name)
    : graph.leaves
        .filter(({ aggregate, name }) => aggregate === need.name && graph.applies(name))
        .map(({ name }) => name);
};

const leafTask = (leaf: Leaf, graph: TaskGraph, gtb: string): MiseTask => {
  const depends = [...new Set(leaf.needs?.(graph).flatMap(need => renderNeed(need, graph)))];

  return {
    ...(depends.length > 0 && { depends }),
    description: `Run gtb's ${leaf.name}`,
    run: `${gtb} task ${leaf.name}`,
  };
};

/**
 * gtb's leaves as mise tasks, for a single-package repository that mise runs
 * them in: each leaf applying to the package, other than one whose name the
 * repository takes, since mise ranks gtb's fragment above the repository's
 * file tasks and a generated task would silently replace one.
 */
export const miseLeafTasks = (
  graph: TaskGraph,
  taken: ReadonlySet<string>,
  gtb: string,
): Readonly<Record<string, MiseTask>> => Object.fromEntries(graph.leaves
  .filter(({ name }) => graph.applies(name) && !taken.has(name))
  .map(leaf => [leaf.name, leafTask(leaf, graph, gtb)]));

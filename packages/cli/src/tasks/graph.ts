import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { AggregateName } from '#src/tasks/aggregates.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import type { LeafSite } from '#src/tasks/needs.js';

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

  const membersAt = (aggregate: AggregateName, site: LeafSite): readonly string[] => leaves
    .filter(leaf => leaf.aggregate === aggregate)
    .filter(site === 'package' ? isApplied : isAppliedAtRoot)
    .map(leaf => leaf.name);

  return {
    discovery,
    applies: name => isApplied(leafNamed(name)),
    appliesAtRoot: name => isAppliedAtRoot(leafNamed(name)),
    leaves,
    membersAt,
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

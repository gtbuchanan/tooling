import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import { workspaceGenerateScripts } from '#src/tasks/generate-scripts.js';
import type { LeafSite, Need } from '#src/tasks/needs.js';
import { rootTaskKey, topo } from '#src/toolchains/turbo/turbo-task.js';

const hasGenerate = (discovery: WorkspaceDiscovery): boolean =>
  workspaceGenerateScripts(discovery).length > 0;

/*
 * The root defines neither `generate` nor `transit`, and turbo resolves a bare
 * name in a root task against the root, so a root leaf reaches those nodes
 * only through their `^` forms. `transit` is turbo's scriptless node for
 * folding a dependency's files into a task's hash (`toolchains/turbo/turbo-aggregates.ts`).
 */
const renderNeed = (
  need: Need,
  site: LeafSite,
  discovery: WorkspaceDiscovery,
): readonly string[] => {
  switch (need.kind) {
    case 'codegen': {
      if (!hasGenerate(discovery)) {
        return [];
      }
      if (need.scope === 'dependencies') {
        return [topo(Aggregate.generate)];
      }
      return site === 'package' ? [Aggregate.generate] : [];
    }
    case 'dependency-sources': {
      return [site === 'package' ? Aggregate.transit : topo(Aggregate.transit)];
    }
    case 'task': {
      if (need.scope === 'dependencies') {
        return [topo(need.name)];
      }
      return [site === 'package' ? need.name : rootTaskKey(need.name)];
    }
  }
};

/**
 * The turbo `dependsOn` a leaf's needs render to where it runs.
 */
export const turboDependsOn = (
  needs: readonly Need[],
  site: LeafSite,
  discovery: WorkspaceDiscovery,
): readonly string[] => needs.flatMap(need => renderNeed(need, site, discovery));

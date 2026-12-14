import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { createTaskGraph } from '#src/tasks/graph.js';
import type { PlanContext } from '#src/tasks/toolchain.js';
import { leaves, toolchains } from '#src/toolchains/index.js';

/**
 * The run options a plan context carries, each left to its default where
 * undefined.
 */
export interface PlanContextOptions {
  readonly force?: boolean | undefined;
  readonly ignored?: ReadonlySet<string> | undefined;
}

/**
 * The context every plan in a run reads, with the task graph built over the
 * discovered workspace. A run neither forces nor ignores anything unless told.
 */
export const createPlanContext = (
  discovery: WorkspaceDiscovery,
  { force = false, ignored = new Set() }: PlanContextOptions = {},
): PlanContext => ({
  discovery,
  force,
  graph: createTaskGraph(leaves, discovery),
  ignored,
  toolchains,
});

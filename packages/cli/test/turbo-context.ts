import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { createTaskGraph } from '#src/tasks/graph.js';
import { type TurboSettings, toolchainTurboSettings } from '#src/tasks/toolchain.js';
import { leaves, toolchains } from '#src/toolchains/index.js';
import type { TurboContext } from '#src/toolchains/turbo/turbo-context.js';

/**
 * The turbo context a plan renders from for `discovery`: the graph over every
 * registered leaf, and the registered toolchains' settings unless others are
 * given.
 */
export const turboContext = (
  discovery: WorkspaceDiscovery,
  settings: TurboSettings = toolchainTurboSettings(toolchains, discovery),
): TurboContext => ({ graph: createTaskGraph(leaves, discovery), settings });

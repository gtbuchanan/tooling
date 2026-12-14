import type { TaskGraph } from '#src/tasks/leaf.js';
import {
  type PlanContext,
  type TurboSettings,
  toolchainTurboSettings,
} from '#src/tasks/toolchain.js';

/**
 * What turbo's config and scripts render from: the task graph, and the
 * settings every toolchain declares for turbo.
 */
export interface TurboContext {
  readonly graph: TaskGraph;
  readonly settings: TurboSettings;
}

/**
 * The turbo context a plan renders from, its settings collected from the
 * toolchains the plan receives.
 */
export const turboContextOf = ({ graph, toolchains }: PlanContext): TurboContext => ({
  graph,
  settings: toolchainTurboSettings(toolchains, graph.discovery),
});

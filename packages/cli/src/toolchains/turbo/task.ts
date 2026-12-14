import type { LeafTask } from '#src/tasks/leaf.js';

/**
 * Turborepo task definition: a leaf's fields plus the edges turbo resolves,
 * which a leaf's needs render to and an aggregate lists directly. `command`
 * needs turbo's `experimentalTaskCommand` future flag.
 */
export interface TurboTask extends Omit<LeafTask, 'dependsOn'> {
  readonly dependsOn?: readonly string[];
}

/**
 * Creates a topological (cross-package) task dependency.
 */
export const topo = (task: string): string => `^${task}`;

const rootTaskPrefix = '//#';

/**
 * Turbo task key for tasks dispatched at the workspace root.
 */
export const rootTaskKey = (name: string): string => `${rootTaskPrefix}${name}`;

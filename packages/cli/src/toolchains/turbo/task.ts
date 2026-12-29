import type { LeafTask, TaskPath } from '#src/tasks/leaf.js';

/**
 * Turborepo task definition: a leaf's fields plus the edges turbo resolves,
 * which a leaf's needs render to and an aggregate lists directly, with each
 * path as turbo writes it. `command` needs turbo's `experimentalTaskCommand`
 * future flag.
 */
export interface TurboTask extends Omit<LeafTask, 'dependsOn' | 'inputs' | 'outputs'> {
  readonly dependsOn?: readonly string[];
  readonly inputs?: readonly string[];
  readonly outputs?: readonly string[];
  readonly passThroughEnv?: readonly string[];
}

/**
 * A task path as turbo writes it.
 */
export const turboPath = (taskPath: TaskPath): string =>
  (typeof taskPath === 'string' ? taskPath : `$TURBO_ROOT$/${taskPath.root}`);

/**
 * Creates a topological (cross-package) task dependency.
 */
export const topo = (task: string): string => `^${task}`;

const rootTaskPrefix = '//#';

/**
 * Turbo task key for tasks dispatched at the workspace root.
 */
export const rootTaskKey = (name: string): string => `${rootTaskPrefix}${name}`;

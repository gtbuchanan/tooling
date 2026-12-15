import { Aggregate } from '#src/tasks/aggregates.js';
import type { MiseTask } from '#src/toolchains/hk/mise-config.js';
import { rootTaskKey } from '#src/toolchains/turbo/task.js';

/*
 * The aggregates CI and a developer run, in name order. `check` runs turbo's
 * alone: hk runs through the git hooks and CI's Pre-Commit job, and a
 * repository wanting it here defines its own `check`.
 */
const entryAggregates = [
  Aggregate.build,
  Aggregate.buildCi,
  Aggregate.check,
  Aggregate.testE2e,
  Aggregate.testSlow,
] as const;

/**
 * The mise aggregates of a turbo build, each running its turbo namesake
 * through `gtb`, for those turbo declares (as a package task or the root's
 * own `//#` task) and the repository doesn't define itself. mise ranks gtb's
 * fragment above the repository's file tasks, so a generated task of the
 * same name would silently replace the repository's.
 */
export const turboAggregateTasks = (
  declared: ReadonlySet<string>,
  repositoryTasks: readonly string[],
  gtb: string,
): Readonly<Record<string, MiseTask>> => Object.fromEntries(entryAggregates
  .filter(name => declared.has(name) || declared.has(rootTaskKey(name)))
  .filter(name => !repositoryTasks.includes(name))
  .map(name => [name, { description: `Run turbo's ${name}`, run: `${gtb} turbo run ${name}` }]));

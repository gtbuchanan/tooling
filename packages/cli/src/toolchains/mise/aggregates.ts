import { localeComparer } from '#src/core/sort.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import type { MiseTask } from '#src/toolchains/hk/mise-config.js';
import { rootTaskKey } from '#src/toolchains/turbo/task.js';

/*
 * The categories each aggregate collects the repository's tasks from, named
 * the way turbo's leaves are (`<verb>:<tool>[:<bucket>]`), so a task named by
 * the convention joins without being registered. Each mirrors its turbo
 * namesake: `build:ci` takes check's categories rather than `check`, so CI
 * never runs check's own `run` twice. `check` collects no hk: hk runs through
 * the git hooks and CI's Pre-Commit job, and a repository wanting it here
 * defines its own `check`.
 */
const checkCategories = ['lint:*', 'test:*:fast', 'typecheck:*'] as const;
const buildCiCategories = [...checkCategories, 'compile:*', 'pack:*'] as const;

const everyCategory = [...buildCiCategories, 'test:*:e2e', 'test:*:slow'] as const;

const aggregateCategories: Readonly<Record<string, readonly string[]>> = {
  [Aggregate.build]: everyCategory,
  [Aggregate.buildCi]: buildCiCategories,
  [Aggregate.check]: checkCategories,
  [Aggregate.testE2e]: ['test:*:e2e'],
  [Aggregate.testSlow]: ['test:*:slow'],
};

// Whether mise's glob names `task`: each `*` stands for exactly one segment
const isNamedBy = (glob: string, task: string): boolean => {
  const globSegments = glob.split(':');
  const taskSegments = task.split(':');

  return globSegments.length === taskSegments.length &&
    globSegments.every((segment, index) => segment === '*' || segment === taskSegments[index]);
};

/**
 * One of the repository's own mise tasks, by the names mise runs it by.
 */
export interface RepositoryTask {
  readonly aliases: readonly string[];
  readonly name: string;
}

const aggregateTask = (
  name: string,
  depends: readonly string[],
  run: string | undefined,
): MiseTask => {
  if (run === undefined) {
    return { depends, description: `Run the repository's ${name} tasks` };
  }

  /*
   * After turbo, since a repository's task may test what turbo builds: a
   * tarball turbo packs, or a dist it compiles.
   */
  return depends.length === 0
    ? { description: `Run turbo's ${name}`, run }
    : {
        depends_post: depends,
        description: `Run turbo's ${name}, then the repository's ${name} tasks`,
        run,
      };
};

/**
 * The mise aggregates CI and a developer run, in name order. Each runs first
 * the repository's tasks in its categories (a category only where a task
 * fills it, since mise fails a run whose glob matches nothing), then, where
 * turbo declares it (as a package task or the root's own `//#` task), its
 * turbo namesake through `gtb`. One with neither is left out, as is one the
 * repository defines itself: mise ranks gtb's fragment above the
 * repository's file tasks, so a generated task of the same name would
 * silently replace the repository's.
 */
export const miseAggregateTasks = (
  declared: ReadonlySet<string>,
  repositoryTasks: readonly RepositoryTask[],
  gtb: string,
): Readonly<Record<string, MiseTask>> => {
  // mise runs a task by an alias too, but a glob reaching only an alias runs nothing
  const taken = new Set(repositoryTasks.flatMap(({ aliases, name }) => [name, ...aliases]));
  const names = repositoryTasks.map(({ name }) => name);

  return Object.fromEntries(Object.entries(aggregateCategories)
    .filter(([name]) => !taken.has(name))
    .flatMap(([name, categories]) => {
      const depends = categories
        .filter(glob => names.some(task => isNamedBy(glob, task)))
        .toSorted(localeComparer);
      const run = declared.has(name) || declared.has(rootTaskKey(name))
        ? `${gtb} turbo run ${name}`
        : undefined;

      return run === undefined && depends.length === 0
        ? []
        : [[name, aggregateTask(name, depends, run)] as const];
    }));
};

/**
 * The repository's tasks one of `aggregates` collects that turbo declares
 * too, as a package task or the root's own `//#` task: the aggregate would
 * run each twice, once as a member and once through turbo.
 */
export const sharedWithTurbo = (
  declared: ReadonlySet<string>,
  repositoryTasks: readonly RepositoryTask[],
  aggregates: Readonly<Record<string, MiseTask>>,
): readonly string[] => {
  // Only an aggregate running turbo runs its members a second time
  const collected = Object.values(aggregates)
    .flatMap(({ depends_post: members = [], run }) => (run === undefined ? [] : members));

  return repositoryTasks
    .map(({ name }) => name)
    .filter(name => declared.has(name) || declared.has(rootTaskKey(name)))
    .filter(name => collected.some(glob => isNamedBy(glob, name)));
};

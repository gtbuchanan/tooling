import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gtbCommand } from '#src/core/gtb-command.js';
import { readProbe } from '#src/core/probe.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import type { MiseTask } from '#src/toolchains/hk/mise-config.js';
import { miseAggregateTasks, sharedWithTurbo } from '#src/toolchains/mise/aggregates.js';
import { generateMiseFragment, miseFragmentFileName } from '#src/toolchains/mise/fragment.js';
import { miseTasks } from '#src/toolchains/mise/tasks.js';
import { isTurboBuild } from '#src/toolchains/turbo/capabilities.js';
import { workspaceTasks } from '#src/toolchains/turbo/config.js';
import { turboContextOf } from '#src/toolchains/turbo/context.js';

// Where gtb wrote the hk tasks before conf.d, loaded through an `includes` entry
const legacyTasksFileName = 'mise.tasks.toml';

const planFragment = (filePath: string, content: string): readonly Finding[] => {
  const stats = statSync(filePath, { throwIfNoEntry: false });
  if (stats === undefined) {
    return [{ changes: ['missing'], content, kind: 'write', path: filePath }];
  }
  if (!stats.isFile()) {
    return [{
      kind: 'problem',
      message: `${filePath}: not a file — remove it so gtb sync can write the mise fragment`,
    }];
  }

  return readFileSync(filePath, 'utf8') === content
    ? []
    : [{ changes: ['out of date'], content, kind: 'write', path: filePath }];
};

/*
While a config still includes it, the old file's tasks take precedence over
conf.d's, so the repository would keep running stale commands. Deleting the
file is enough: mise skips an include naming a file that isn't there. It stays
a problem rather than a deletion because sync only ever writes.
*/
const planLegacyTasks = (filePath: string): readonly Finding[] =>
  (existsSync(filePath)
    ? [{
        kind: 'problem',
        message: `${filePath}: gtb now writes the hk tasks to ${miseFragmentFileName} ` +
          '— delete this file and its [task_config] includes entry',
      }]
    : []);

/*
 * The aggregates the fragment carries, or `unknowable` on a machine without
 * mise, which can't list the repository's tasks however the repository is
 * fixed, so it can't compute the fragment CI writes either.
 */
type Aggregates =
  | {
    readonly kind: 'known';
    readonly problems: readonly Finding[];
    readonly tasks: Readonly<Record<string, MiseTask>>;
  }
  | { readonly kind: 'unknowable' };

/*
 * The mise aggregates: the repository's own tasks each collects, and in a
 * turbo build the turbo namesake it runs. Until mise lists the repository's
 * tasks, any aggregate might share a name with one, which a generated task
 * would silently replace, so a failed listing generates none.
 */
const aggregatesOf = (context: PlanContext): Aggregates => {
  const { discovery } = context;
  const listed = readProbe(discovery.root.probes, miseTasks);
  if (listed.kind === 'unavailable') {
    return { kind: 'unknowable' };
  }
  if (listed.kind === 'failed') {
    return {
      kind: 'known',
      problems: [{
        kind: 'problem',
        message: `${discovery.rootDir}: gtb generates no mise aggregates until it can read the ` +
          `repository's own mise tasks — ${listed.message}`,
      }],
      tasks: {},
    };
  }
  const repositoryTasks = listed.kind === 'resolved' ? listed.tasks : [];
  const declared = isTurboBuild(discovery)
    ? new Set(workspaceTasks(turboContextOf(context)).map(([key]) => key))
    : new Set<string>();

  const tasks = miseAggregateTasks(declared, repositoryTasks, gtbCommand(discovery.cli).join(' '));

  return {
    kind: 'known',
    problems: sharedWithTurbo(declared, repositoryTasks, tasks).map(name => ({
      kind: 'problem',
      message: `${discovery.rootDir}: the mise task ${name} shares its name with a turbo task, ` +
        'so the mise aggregates would run both — rename the mise task',
    })),
    tasks,
  };
};

/**
 * Generates gtb's conf.d fragment. Only a repo configuring mise gets it,
 * whether or not it builds with gtb: an hk-only adopter runs gtb from mise's
 * `npm:` backend. mise loads conf.d without being asked, so a fragment in a
 * repo with no mise config would start configuring one.
 */
export const planMiseFragment = (context: PlanContext): readonly Finding[] => {
  const { discovery } = context;
  if (discovery.root.miseFiles.every(file => !file.endsWith('.toml'))) {
    return [];
  }
  const aggregates = aggregatesOf(context);
  if (aggregates.kind === 'unknowable') {
    return [];
  }

  return [
    ...planFragment(
      path.join(discovery.rootDir, miseFragmentFileName),
      generateMiseFragment(discovery, aggregates.tasks),
    ),
    ...aggregates.problems,
    ...planLegacyTasks(path.join(discovery.rootDir, legacyTasksFileName)),
  ];
};

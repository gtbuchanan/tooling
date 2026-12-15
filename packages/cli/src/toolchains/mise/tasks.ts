import { realpathSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import * as v from 'valibot';
import { toPosixRelative } from '#src/core/paths.js';
import type { Probe, ProbeSource } from '#src/core/probe.js';
import { resolveExitCode } from '#src/core/process.js';
import { localeComparer } from '#src/core/sort.js';
import { miseFragmentFileName } from '#src/toolchains/mise/fragment.js';

/**
 * One task the repository defines for mise itself, wherever it does.
 */
export interface MiseTask {
  readonly name: string;
  /**
   * The file defining it, as a POSIX path relative to the root: a config
   * file, or the task's own file under a task directory.
   */
  readonly source: string;
}

/**
 * What `mise tasks` reported about the repository's own tasks.
 *
 * - `absent`: the root holds no mise config, so mise never ran.
 * - `failed`: mise ran but couldn't list the tasks, with why.
 * - `resolved`: the tasks the repository defines, sorted by name.
 * - `unavailable`: mise couldn't start, as on a machine without it.
 */
export type MiseTasks =
  | { readonly kind: 'absent' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'resolved'; readonly tasks: readonly MiseTask[] }
  | { readonly kind: 'unavailable'; readonly message: string };

/**
 * How a `mise tasks` run ended: never started, or exited with a code.
 */
export type MiseRun =
  | { readonly kind: 'unspawned'; readonly message: string }
  | {
    readonly code: number;
    readonly kind: 'exited';
    readonly stderr: string;
    readonly stdout: string;
  };

const TaskOutputSchema = v.array(v.looseObject({
  global: v.boolean(),
  name: v.string(),
  source: v.string(),
}));

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const unreadable: MiseTasks = {
  kind: 'failed',
  message: 'mise tasks printed output gtb cannot read',
};

// Whether a path relative to the root stays inside it
const isWithin = (relative: string): boolean =>
  relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative);

/*
 * mise lists every task the directory can run, so a user's global tasks and
 * tasks from a config above the root come along with the repository's own.
 * Only the repository's own can collide with what gtb generates there.
 */
const readTasks = (stdout: string, rootDir: string): MiseTasks => {
  const result = v.safeParse(TaskOutputSchema, parseJson(stdout));
  if (!result.success) {
    return unreadable;
  }

  const tasks = result.output
    .filter(({ global }) => !global)
    .map(({ name, source }) => ({ name, source: toPosixRelative(rootDir, source) }))
    .filter(({ source }) => isWithin(source))
    .toSorted((left, right) => localeComparer(left.name, right.name));

  return { kind: 'resolved', tasks };
};

/**
 * What a `mise tasks` run at `rootDir` says about the repository's tasks.
 */
export const interpretMiseTasks = (run: MiseRun, rootDir: string): MiseTasks => {
  if (run.kind === 'unspawned') {
    return { kind: 'unavailable', message: `mise could not start: ${run.message}` };
  }

  if (run.code === 0) {
    return readTasks(run.stdout, rootDir);
  }
  // mise killed by a signal or failing silently prints nothing, so the code carries the cause
  const stderr = run.stderr.trim();
  const failure = `mise tasks failed (exit ${String(run.code)})`;

  return { kind: 'failed', message: stderr === '' ? failure : `${failure}: ${stderr}` };
};

/**
 * The config paths mise ignores for the probe: any the environment already
 * ignores, and gtb's fragment.
 */
export const ignoredConfigPaths = (existing: string | undefined, fragment: string): string =>
  (existing === undefined || existing === ''
    ? fragment
    : `${existing}${path.delimiter}${fragment}`);

/**
 * The environment mise lists the tasks in: `env` with gtb's fragment ignored,
 * and without `MISE_ENV`, which loads one developer's or job's env-specific
 * config into a listing that decides a committed file.
 */
export const miseProbeEnvironment = (
  { MISE_ENV: _env, ...env }: NodeJS.ProcessEnv,
  dir: string,
): NodeJS.ProcessEnv => ({
  ...env,
  MISE_IGNORED_CONFIG_PATHS: ignoredConfigPaths(
    env['MISE_IGNORED_CONFIG_PATHS'],
    path.join(dir, miseFragmentFileName),
  ),
});

/**
 * `tasks` less any defined in a file git doesn't track, where `tracked`
 * lists the root's tracked files, or every task where there is no listing.
 * An untracked config, such as `mise.local.toml`, is one machine's: a task
 * there would make the committed fragment differ from machine to machine.
 */
export const keepTracked = (
  tasks: MiseTasks,
  tracked: ReadonlySet<string> | undefined,
): MiseTasks => (tracked !== undefined && tasks.kind === 'resolved'
  ? { ...tasks, tasks: tasks.tasks.filter(({ source }) => tracked.has(source)) }
  : tasks);

// The root's tracked files as POSIX paths, or nothing where git can't list them
const listTracked = (dir: string): ReadonlySet<string> | undefined => {
  const result = spawnSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8' });

  return result.error === undefined && result.status === 0
    ? new Set(result.stdout.split('\0').filter(file => file !== ''))
    : undefined;
};

const runMiseTasks = (dir: string): MiseRun => {
  const result = spawnSync('mise', ['tasks', '--json', '--hidden'], {
    cwd: dir,
    encoding: 'utf8',
    env: miseProbeEnvironment(process.env, dir),
  });

  if (result.error !== undefined) {
    return { kind: 'unspawned', message: result.error.message };
  }

  return {
    code: resolveExitCode(result.status ?? undefined, result.signal ?? undefined),
    kind: 'exited',
    stderr: result.stderr,
    stdout: result.stdout,
  };
};

/*
 * A lockfile alone configures nothing, as the fragment's plan reads it. mise
 * reports each source by its resolved path, so the root is resolved too, or
 * a root reached through a symlink or a Windows short name would place every
 * task outside it.
 */
const collectMiseTasks = ({ dir, miseFiles }: ProbeSource): MiseTasks => {
  if (miseFiles.every(file => !file.endsWith('.toml'))) {
    return { kind: 'absent' };
  }
  const root = realpathSync.native(dir);

  return keepTracked(interpretMiseTasks(runMiseTasks(root), root), listTracked(root));
};

const MiseTaskSchema = v.object({ name: v.string(), source: v.string() });

const MiseTasksSchema = v.variant('kind', [
  v.object({ kind: v.literal('absent') }),
  v.object({ kind: v.literal('failed'), message: v.string() }),
  v.object({ kind: v.literal('resolved'), tasks: v.array(MiseTaskSchema) }),
  v.object({ kind: v.literal('unavailable'), message: v.string() }),
]);

/**
 * The tasks the repository defines for mise, in any location mise reads
 * them from, with gtb's own fragment hidden so a task it would shadow still
 * shows. Collected only where gtb writes that fragment: a root holding a
 * mise config discovery finds. Elsewhere the probe is `absent`, since no
 * generated task can collide with the repository's own.
 */
export const miseTasks: Probe<MiseTasks> = {
  collect: collectMiseTasks,
  name: 'miseTasks',
  schema: MiseTasksSchema,
};

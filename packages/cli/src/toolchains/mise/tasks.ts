import { readdirSync, realpathSync } from 'node:fs';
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
  /**
   * The other names mise runs it by.
   */
  readonly aliases: readonly string[];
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
 * - `unavailable`: no mise to run, as on a machine without it.
 */
export type MiseTasks =
  | { readonly kind: 'absent' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'resolved'; readonly tasks: readonly MiseTask[] }
  | { readonly kind: 'unavailable'; readonly message: string };

/**
 * How a `mise tasks` run ended: never started or cut short, with the error's
 * code where it has one, or exited with a code.
 */
export type MiseRun =
  | { readonly code: string | undefined; readonly kind: 'unspawned'; readonly message: string }
  | {
    readonly code: number;
    readonly kind: 'exited';
    readonly stderr: string;
    readonly stdout: string;
  };

const NamesSchema = v.array(v.string());

const TaskOutputSchema = v.array(v.looseObject({
  aliases: NamesSchema,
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
 */
const readTasks = (stdout: string, rootDir: string): MiseTasks => {
  const result = v.safeParse(TaskOutputSchema, parseJson(stdout));
  if (!result.success) {
    return unreadable;
  }

  const tasks = result.output
    .filter(({ global }) => !global)
    .map(({ aliases, name, source }) => ({
      aliases,
      name,
      source: toPosixRelative(rootDir, source),
    }))
    .filter(({ source }) => isWithin(source))
    .toSorted((left, right) => localeComparer(left.name, right.name));

  return { kind: 'resolved', tasks };
};

/**
 * What a `mise tasks` run at `rootDir` says about the repository's tasks.
 */
export const interpretMiseTasks = (run: MiseRun, rootDir: string): MiseTasks => {
  // Only a missing mise means it can't run here; any other error cut short one that started
  if (run.kind === 'unspawned') {
    return run.code === 'ENOENT'
      ? { kind: 'unavailable', message: `mise could not start: ${run.message}` }
      : { kind: 'failed', message: `mise tasks failed: ${run.message}` };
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
 * ignores, and `paths`.
 */
export const ignoredConfigPaths = (
  existing: string | undefined,
  paths: readonly string[],
): string =>
  [...(existing === undefined || existing === '' ? [] : [existing]), ...paths]
    .join(path.delimiter);

/**
 * The environment mise lists the tasks in: `env` with `ignored` config paths
 * ignored, and without `MISE_ENV`, which loads one developer's or job's
 * env-specific config into a listing that decides a committed file.
 */
export const miseProbeEnvironment = (
  { MISE_ENV: _env, ...env }: NodeJS.ProcessEnv,
  ignored: readonly string[],
): NodeJS.ProcessEnv => ({
  ...env,
  MISE_IGNORED_CONFIG_PATHS: ignoredConfigPaths(env['MISE_IGNORED_CONFIG_PATHS'], ignored),
});

// The local configs mise reads by name, relative to the root
const localConfigNames = [
  '.config/mise.local.toml',
  '.config/mise/config.local.toml',
  '.mise.local.toml',
  '.mise/config.local.toml',
  'mise.local.toml',
  'mise/config.local.toml',
] as const;

// The directories mise reads every config in, relative to the root
const confDirectories = ['.config/mise/conf.d', '.mise/conf.d', 'mise/conf.d'] as const;

const listFiles = (dir: string): readonly string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * The machine-local configs mise would read at `dir`, which mise names
 * `*.local.toml`: each name mise reads, whether or not it exists, and those
 * in a `conf.d`. They never reach CI, so the probe ignores them, which leaves
 * the shared task a local one overrides in the listing.
 */
export const localMiseConfigs = (dir: string): readonly string[] => [
  ...localConfigNames.map(name => path.join(dir, name)),
  ...confDirectories.flatMap(confDir => listFiles(path.join(dir, confDir))
    .filter(file => file.endsWith('.local.toml'))
    .map(file => path.join(dir, confDir, file))),
];

const runMiseTasks = (dir: string, ignored: readonly string[]): MiseRun => {
  const result = spawnSync('mise', ['tasks', '--json', '--hidden'], {
    cwd: dir,
    encoding: 'utf8',
    env: miseProbeEnvironment(process.env, ignored),
  });

  if (result.error !== undefined) {
    const { error } = result;
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;

    return { code, kind: 'unspawned', message: error.message };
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

  const fragment = path.join(root, miseFragmentFileName);

  return interpretMiseTasks(runMiseTasks(root, [fragment, ...localMiseConfigs(root)]), root);
};

const MiseTaskSchema = v.object({
  aliases: NamesSchema,
  name: v.string(),
  source: v.string(),
});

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

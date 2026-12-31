import path from 'node:path';
import { toPosixRelative } from '#src/core/paths.js';
import { localeComparer } from '#src/core/sort.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import {
  type FutureFlag,
  type ToolTask,
  type TurboSettings,
  monorepoFlags,
} from '#src/tasks/toolchain.js';
import { toTurboGlobs } from '#src/tasks/turbo-globs.js';
import { type TaskEntry, aggregateTasks } from '#src/toolchains/turbo/aggregates.js';
import type { TurboContext } from '#src/toolchains/turbo/context.js';
import { leafTasks, leafTurboTask } from '#src/toolchains/turbo/leaf-tasks.js';
import { rootPackageTasks } from '#src/toolchains/turbo/root-package.js';
import { type TurboTask, turboPath } from '#src/toolchains/turbo/task.js';
import { buildInclude } from '#src/toolchains/typescript/layout.js';

/**
 * Generated turbo.json structure.
 */
export interface TurboJson {
  readonly $schema: string;
  /**
   * Always `false`. Left on, turbo rewrites a managed block into the root
   * `AGENTS.md` whenever it detects an AI agent, which surfaces as an
   * uncommitted change in every agent session.
   */
  readonly agentGuidance: false;
  /**
   * The future flags the toolchains turn on. Emitted only when one does.
   */
  readonly futureFlags?: Readonly<Partial<Record<FutureFlag, true>>>;
  /**
   * Files hashed into every task. Emitted only when discovery detects them.
   */
  readonly globalDependencies?: readonly string[];
  readonly tasks: Readonly<Record<string, TurboTask>>;
}

/*
 * Self-hosted packages run gtb from the CLI's source through a relative-path
 * script rather than a dependency, so no task edge reaches the CLI and an
 * edit to it would otherwise replay every other package's cached results.
 */
const vendoredCliSources = (rootDir: string, cliDir: string): readonly string[] => {
  const rel = toPosixRelative(rootDir, cliDir);
  return ['package.json', ...buildInclude.flatMap(toTurboGlobs)]
    .map(file => path.posix.join(rel, file));
};

/*
 * A tool task named like a leaf or an aggregate would collapse into one
 * key with it, and whichever entry came last would silently win.
 */
const rejectTakenNames = (leaves: readonly Leaf[], tasks: readonly ToolTask[]): void => {
  const taken = new Set<string>([...leaves.map(leaf => leaf.name), ...Object.values(Aggregate)]);
  const clashing = tasks.map(task => task.name).filter(name => taken.has(name));
  if (clashing.length === 0) {
    return;
  }

  throw new Error(`Tool tasks take a leaf's or an aggregate's name: '${clashing.join('\', \'')}'`);
};

/*
 * A leaf with a root variant hashes, under it, everything the root holds
 * rather than a package's source directories, which a root of build tooling
 * lacks: a Rust repository's ESLint lints its crates' Markdown.
 */
const rootSourced = (entries: readonly TaskEntry[], graph: TaskGraph): readonly TaskEntry[] =>
  entries.map(([name, task]): TaskEntry => {
    const inputs = graph.leaves.find(leaf => leaf.name === name)?.root?.task(graph).inputs;

    return [name, inputs === undefined ? task : { ...task, inputs: inputs.map(turboPath) }];
  });

/**
 * Every task the workspace declares: the leaf tasks applying in it, the
 * tasks turbo runs for the toolchains' own tools, then the aggregates over
 * both.
 */
export const workspaceTasks = ({ graph, settings }: TurboContext): readonly TaskEntry[] => {
  const { leaves } = graph;
  const { overrides, runsUnder, tasks } = settings;
  rejectTakenNames(leaves, tasks);
  const leafEntries = leafTasks(leaves, graph);

  const packageTasks = [
    ...leafEntries,
    ...tasks.map(({ name }): TaskEntry => [name, { cache: true }]),
    ...aggregateTasks(graph, leafEntries, settings),
  ].map(([name, task]): TaskEntry =>
    [name, runsUnder.some(aggregate => aggregate === name) ? { ...task, cache: true } : task]);
  const isRootMonorepo = !graph.discovery.isMonorepo &&
    settings.futureFlags.some(flag => monorepoFlags.includes(flag));
  const declared = isRootMonorepo
    ? [...packageTasks, ...rootPackageTasks(
        rootSourced(packageTasks, graph),
        leafEntries.map(([name]) => name),
        tasks.map(({ name }) => name),
      )]
    : packageTasks;

  /*
   * A leaf no package runs but an override names, as the upload a Cargo
   * package's report pulls in, is declared from the leaf itself.
   */
  const declaredNames = new Set(declared.map(([name]) => name));
  const undeclared = [...new Set(overrides.map(({ task }) => task))]
    .filter(task => !declaredNames.has(task))
    .flatMap(task => leaves
      .filter(leaf => leaf.name === task)
      .map((leaf): TaskEntry => [task, leafTurboTask(leaf, graph)]));

  /*
   * turbo takes a package's own entry in place of the task's, merging
   * nothing, so each override starts from the task's entry to keep the edges
   * it doesn't replace.
   * It's cached unless that entry opts out, as an upload does.
   */
  const byName = new Map([...declared, ...undeclared]);

  return [
    ...declared,
    ...undeclared,
    ...overrides.map(({
      command,
      dependsOn,
      env,
      outputs,
      package: pkg,
      passThroughEnv,
      task,
    }): TaskEntry => [
      `${pkg}#${task}`,
      {
        cache: true,
        ...byName.get(task),
        ...(command !== undefined && { command }),
        ...(dependsOn !== undefined && { dependsOn }),
        ...(env !== undefined && { env }),
        ...(outputs !== undefined && { outputs: outputs.map(turboPath) }),
        ...(passThroughEnv !== undefined && { passThroughEnv }),
      },
    ]),
  ];
};

/*
 * An override's command needs turbo's task-command flag, so the flag follows
 * the commands rather than each toolchain having to ask for it.
 */
const futureFlagsOf = ({ futureFlags, overrides }: TurboSettings): readonly FutureFlag[] =>
  (overrides.some(({ command }) => command !== undefined) &&
    !futureFlags.includes('experimentalTaskCommand')
    ? [...futureFlags, 'experimentalTaskCommand']
    : futureFlags);

/**
 * Generates turbo.json from the task graph and the toolchains' settings.
 */
export const generateTurboJson = (turbo: TurboContext): TurboJson => {
  const { graph: { discovery }, settings } = turbo;
  const futureFlags = futureFlagsOf(settings);
  /*
   * Self-hosted workspaces vendor tool-config packages (eslint-config,
   * vitest-config) internally. Turbo hashes internal dependencies by their
   * files only, so a lockfile-only bump to one of their plugins (e.g. an
   * eslint plugin pinned via the root catalog) never reaches sibling tasks
   * that consume the plugin without a task edge — CI then replays stale
   * passes. Salting the global hash with the lockfile closes that seam.
   * Consumers resolve those packages externally, where turbo's per-package
   * transitive closure already invalidates correctly, so they keep
   * granular caching.
   */
  const { cli, root: { miseFiles }, rootDir } = discovery;
  const selfHosted = cli.kind === 'workspace'
    ? ['pnpm-lock.yaml', ...vendoredCliSources(rootDir, cli.dir)]
    : [];
  const globalDependencies = [...miseFiles, ...selfHosted].toSorted(localeComparer);
  const tasks = workspaceTasks(turbo);

  return {
    $schema: 'https://turbo.build/schema.json',
    agentGuidance: false,
    ...(futureFlags.length > 0 && {
      futureFlags: Object.fromEntries(futureFlags.map(flag => [flag, true])),
    }),
    ...(globalDependencies.length > 0 && { globalDependencies }),
    tasks: Object.fromEntries(tasks),
  };
};

export {
  forbiddenRootScripts,
  generatePackageScripts,
  generateRequiredRootScripts,
  generateRootScripts,
  retiredScripts,
  staleAliasScripts,
  staleLeafScripts,
} from '#src/toolchains/turbo/scripts.js';

import type { SubCommandsDef } from 'citty';
import type { Capability } from '#src/core/capability.js';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { Probe } from '#src/core/probe.js';
import { localeComparer } from '#src/core/sort.js';
import type { AggregateName } from '#src/tasks/aggregates.js';
import type {
  Leaf,
  PublishingLeaf,
  Report,
  ReportKind,
  TaskGraph,
  TaskPath,
} from '#src/tasks/leaf.js';
import { publishingCommands } from '#src/tasks/publishing.js';

type TaskCommand = SubCommandsDef[string];

/**
 * A leaf, and the `gtb task` subcommand its script runs.
 */
export interface LeafRegistration {
  readonly command: TaskCommand;
  readonly leaf: Leaf;
}

/**
 * A `gtb task` subcommand no leaf runs: one a consumer invokes by hand, which
 * gets neither a script nor a turbo task.
 */
export interface CommandRegistration {
  readonly command: TaskCommand;
  readonly name: string;
}

/**
 * A publishing leaf, and the `gtb task` subcommand its script runs, built from
 * every report of the kind it publishes.
 */
export interface PublishingRegistration {
  readonly commandFor: (reports: readonly Report[]) => TaskCommand;
  readonly leaf: PublishingLeaf;
}

/**
 * One `gtb task` subcommand a toolchain contributes.
 */
export type Registration = CommandRegistration | LeafRegistration | PublishingRegistration;

/**
 * What a toolchain's plan may read of the workspace and the run.
 */
export interface PlanContext {
  readonly discovery: WorkspaceDiscovery;
  /**
   * Overwrite what a plan would otherwise preserve, such as existing scripts.
   */
  readonly force: boolean;
  /**
   * The task graph over every registered leaf and the pass's discovery,
   * built once per planning pass so a plan can read the whole graph without
   * importing the registry, which imports every toolchain and with it the
   * plan. Sync re-plans against fresh discovery, so a graph lasts one pass.
   */
  readonly graph: TaskGraph;
  /**
   * Task and script names `--ignore` removes from planning.
   */
  readonly ignored: ReadonlySet<string>;
  /**
   * Every registered toolchain, for a plan rendering what the others declare
   * for it, as the turbo toolchain renders their turbo settings. Passed
   * rather than imported for the same reason as the graph.
   */
  readonly toolchains: readonly Toolchain[];
}

/**
 * One thing a plan found out of date. A `write` is a file `gtb sync` would
 * change, planned only where its content differs, with what the change does;
 * its `path` is absolute, since sync can run against a workspace other than
 * the current directory. A `problem` is drift only a hand edit fixes.
 */
export type Finding =
  | {
    readonly changes: readonly [string, ...string[]];
    readonly content: string;
    readonly kind: 'write';
    readonly path: string;
  }
  | { readonly kind: 'problem'; readonly message: string };

/**
 * What one owner of generated files finds out of date in the workspace, empty
 * where nothing is.
 */
export type Plan = (context: PlanContext) => readonly Finding[];

/**
 * A turbo future flag a toolchain can turn on in the root `turbo.json`.
 */
export type FutureFlag = 'experimentalCargoWorkspaces' | 'experimentalTaskCommand';

/**
 * The future flags under which turbo discovers packages beyond the
 * JavaScript workspace, which makes it treat any repository as a monorepo.
 */
export const monorepoFlags: readonly FutureFlag[] = ['experimentalCargoWorkspaces'];

/**
 * The argument array turbo spawns for a task, with no shell.
 */
export type TaskCommandLine = readonly [string, ...string[]];

/**
 * What a task override replaces: the command turbo supplies, the task's
 * dependencies, or both. One replacing neither would only copy the task's
 * entry, so it can't be written.
 * @remarks
 * Without a `command` turbo keeps supplying its own, and `dependsOn`
 * replaces the task's own dependencies.
 */
export type TaskReplacement =
  | { readonly command: TaskCommandLine; readonly dependsOn?: readonly string[] }
  | { readonly command?: TaskCommandLine; readonly dependsOn: readonly string[] };

/**
 * A task's entry in one package, as a Cargo workspace's own `lint` runs
 * clippy over every target rather than turbo's default ones. Keyed to the
 * package, since a command on the bare task would run in every package,
 * JavaScript ones included.
 */
export type TaskOverride = TaskReplacement & {
  /**
   * Environment variables hashed into the task, wildcards allowed, for a
   * task whose result they change though turbo hashes them for none of its
   * own.
   */
  readonly env?: readonly string[];
  /**
   * The files the task leaves for turbo to cache and restore, replacing the
   * task's own. Without them a cache hit replays the log alone.
   */
  readonly outputs?: readonly TaskPath[];
  /**
   * The package it applies in, as turbo names it in its graph.
   */
  readonly package: string;
  /**
   * Environment variables turbo passes to the task without hashing them,
   * wildcards allowed, for one the task needs whose value differs between
   * machines without changing its result.
   */
  readonly passThroughEnv?: readonly string[];
  /**
   * The reports the task writes, relative to the package, which a leaf
   * publishing their kind uploads from that package as it does a leaf's.
   */
  readonly reports?: readonly Report[];
  readonly task: string;
};

/**
 * A task turbo supplies the command for on a toolchain's behalf, as it runs
 * `cargo test` for a task named `test` in a Cargo crate, belonging to one or
 * more of gtb's aggregates.
 */
export interface ToolTask {
  readonly aggregates: readonly [AggregateName, ...AggregateName[]];
  readonly name: string;
}

/**
 * What a toolchain sets in the root `turbo.json` apart from its leaves' tasks.
 */
export interface TurboSettings {
  readonly futureFlags: readonly FutureFlag[];
  /**
   * Commands replacing turbo's own for a task in one package. Each starts
   * from the task's own entry and is cached explicitly, like the tasks a
   * tool runs under.
   */
  readonly overrides: readonly TaskOverride[];
  /**
   * Aggregates the toolchain's tool runs a task of its own under, one turbo
   * supplies the command for rather than a leaf, as turbo runs clippy under
   * `lint` in a Cargo crate. Each is declared even where no leaf feeds it,
   * so it still runs and its parents still wait on it, and cached
   * explicitly, since turbo may leave the tool's tasks uncached otherwise.
   */
  readonly runsUnder: readonly AggregateName[];
  /**
   * Tasks turbo supplies the command for under a name of their own rather
   * than an aggregate's. Each is declared, cached explicitly for the same
   * reason, and made a member of its aggregate.
   */
  readonly tasks: readonly ToolTask[];
}

/**
 * One toolchain: everything the CLI knows about a tool, held in the tool's own
 * module so adding one edits nothing central.
 */
export interface Toolchain {
  /**
   * What discovery looks for on the toolchain's behalf. Registered as the
   * whole of its `capabilities.ts` module, so a capability defined there
   * cannot be left out and silently never hold.
   */
  readonly detects?: readonly Capability[];
  readonly plan?: Plan;
  /**
   * What discovery collects at the root on the toolchain's behalf, which its
   * plan and turbo settings read back with `readProbe`.
   */
  readonly probes?: readonly Probe<unknown>[];
  readonly registrations: readonly Registration[];
  readonly turbo?: (discovery: WorkspaceDiscovery) => Partial<TurboSettings>;
}

const distinct = <T extends string>(values: readonly T[]): readonly T[] =>
  [...new Set(values)].toSorted(localeComparer);

/*
 * Two toolchains can run the same task under the same aggregates, which is
 * one task. Under different ones it would be declared once and belong to
 * all of them, which neither toolchain asked for.
 */
// Whether two declarations of a task name the same aggregates, in any order
const haveSameAggregates = (left: ToolTask, right: ToolTask): boolean =>
  left.aggregates.length === right.aggregates.length &&
  left.aggregates.every(aggregate => right.aggregates.includes(aggregate));

const distinctTasks = (tasks: readonly ToolTask[]): readonly ToolTask[] => {
  const first = tasks.filter((task, index) =>
    tasks.findIndex(other => other.name === task.name) === index);
  const isConflicting = (task: ToolTask): boolean =>
    tasks.some(other => other.name === task.name && !haveSameAggregates(other, task));
  const conflicting = first.filter(isConflicting).map(task => task.name);
  if (conflicting.length > 0) {
    throw new Error(`Tool tasks run under two aggregates: '${conflicting.join('\', \'')}'`);
  }

  return first;
};

/*
 * turbo.json holds one entry per key, so a second override of a task in the
 * same package would silently replace the first.
 */
const distinctOverrides = (
  overrides: readonly TaskOverride[],
): readonly TaskOverride[] => {
  const keys = overrides.map(override => `${override.package}#${override.task}`);
  const repeated = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  if (repeated.length > 0) {
    throw new Error(`Toolchains override one task twice: '${repeated.join('\', \'')}'`);
  }

  return overrides;
};

/**
 * Every toolchain's turbo settings for the workspace, the flags and
 * aggregates deduplicated and in name order, since two toolchains can need
 * the same flag, and the tasks in registry order.
 */
export const toolchainTurboSettings = (
  toolchains: readonly Toolchain[],
  discovery: WorkspaceDiscovery,
): TurboSettings => {
  const settings = toolchains.flatMap(({ turbo }) =>
    (turbo === undefined ? [] : [turbo(discovery)]));
  const overrides = settings.flatMap(({ overrides: declared = [] }) => declared);
  const publishers = toolchains
    .flatMap(({ registrations }) => registrations)
    .flatMap(registration => ('commandFor' in registration ? [registration.leaf] : []));

  return {
    futureFlags: distinct(settings.flatMap(({ futureFlags = [] }) => futureFlags)),
    overrides: distinctOverrides([
      ...overrides,
      ...publishingCommands(publishers, overrides, discovery.cli),
    ]),
    runsUnder: distinct(settings.flatMap(({ runsUnder = [] }) => runsUnder)),
    tasks: distinctTasks(settings.flatMap(({ tasks = [] }) => tasks)),
  };
};

/**
 * Every capability the toolchains declare, which is what discovery looks for.
 */
export const toolchainCapabilities = (
  toolchains: readonly Toolchain[],
): readonly Capability[] => toolchains.flatMap(({ detects = [] }) => detects);

/**
 * Every probe the toolchains declare, which is what discovery collects.
 */
export const toolchainProbes = (
  toolchains: readonly Toolchain[],
): readonly Probe<unknown>[] => toolchains.flatMap(({ probes = [] }) => probes);

/**
 * Every toolchain's plan, in registry order.
 */
export const toolchainPlans = (toolchains: readonly Toolchain[]): readonly Plan[] =>
  toolchains.flatMap(({ plan }) => (plan === undefined ? [] : [plan]));

/**
 * Every plan's findings, in order.
 */
export const planFindings = (
  plans: readonly Plan[],
  context: PlanContext,
): readonly Finding[] => plans.flatMap(plan => plan(context));

const registrationsOf = (toolchains: readonly Toolchain[]): readonly Registration[] =>
  toolchains.flatMap(toolchain => toolchain.registrations);

const registrationName = (registration: Registration): string =>
  'leaf' in registration ? registration.leaf.name : registration.name;

/*
 * Every leaf name reachable from `names` by following `supersedes`. A leaf
 * reaching its own name is in a cycle, and narrowing would withdraw each leaf
 * in it wherever they all apply.
 */
const supersededThrough = (
  leaves: readonly Leaf[],
  names: readonly string[],
  seen: ReadonlySet<string>,
): ReadonlySet<string> => {
  const unseen = names.filter(name => !seen.has(name));
  return unseen.length === 0
    ? seen
    : supersededThrough(
        leaves,
        unseen.flatMap(name => leaves.find(leaf => leaf.name === name)?.supersedes ?? []),
        new Set([...seen, ...unseen]),
      );
};

/*
 * Narrows each superseded leaf to the packages none of its superseders apply
 * to. Done here rather than in the superseded leaf's own `appliesTo`, which
 * would have to import every toolchain that replaces it.
 */
const withdrawSuperseded = (leaves: readonly Leaf[]): readonly Leaf[] => {
  const unknown = leaves
    .flatMap(leaf => leaf.supersedes ?? [])
    .filter(name => leaves.every(leaf => leaf.name !== name));
  if (unknown.length > 0) {
    throw new Error(`No leaf to supersede is registered as '${unknown.join('\', \'')}'`);
  }
  const cyclic = leaves
    .filter(leaf => supersededThrough(leaves, leaf.supersedes ?? [], new Set()).has(leaf.name))
    .map(leaf => leaf.name);
  if (cyclic.length > 0) {
    throw new Error(`Leaves supersede themselves through a cycle: '${cyclic.join('\', \'')}'`);
  }

  return leaves.map((leaf): Leaf => {
    const superseders = leaves.filter(other => other.supersedes?.includes(leaf.name) ?? false);

    return superseders.length === 0
      ? leaf
      : {
          ...leaf,
          appliesTo: pkg =>
            leaf.appliesTo(pkg) && superseders.every(superseder => !superseder.appliesTo(pkg)),
        };
  });
};

/*
 * The leaves registered with a command of their own, in name order: every leaf
 * but the publishing ones, which are derived from these.
 */
const declaringLeaves = (toolchains: readonly Toolchain[]): readonly Leaf[] =>
  registrationsOf(toolchains)
    .flatMap(registration =>
      ('commandFor' in registration || !('leaf' in registration) ? [] : [registration.leaf]))
    .toSorted((left, right) => localeComparer(left.name, right.name));

const reportsOf = (leaves: readonly Leaf[], kind: ReportKind): readonly Report[] =>
  leaves.flatMap(leaf => (leaf.reports ?? []).filter(report => report.kind === kind));

const publishingLeaf = (
  { publishes, ...leaf }: PublishingLeaf,
  declaring: readonly Leaf[],
): Leaf => {
  const sources = declaring.filter(candidate => reportsOf([candidate], publishes).length > 0);

  return { ...leaf, appliesTo: pkg => sources.some(source => source.appliesTo(pkg)) };
};

/**
 * Every leaf the toolchains register, in name order, which is the order each
 * aggregate lists its members in. Toolchain order would serve none of them:
 * one toolchain's leaves belong to different aggregates.
 */
export const toolchainLeaves = (toolchains: readonly Toolchain[]): readonly Leaf[] => {
  /*
   * Narrowed before the publishers are derived from them, so a publisher
   * withdraws wherever every leaf declaring its kind has been superseded.
   */
  const declaring = withdrawSuperseded(declaringLeaves(toolchains));
  const publishing = registrationsOf(toolchains).flatMap(registration =>
    ('commandFor' in registration ? [publishingLeaf(registration.leaf, declaring)] : []));

  return [...declaring, ...publishing]
    .toSorted((left, right) => localeComparer(left.name, right.name));
};

/**
 * Every report of one kind the toolchains' leaves declare, in leaf name order.
 */
export const toolchainReports = (
  toolchains: readonly Toolchain[],
  kind: ReportKind,
): readonly Report[] => reportsOf(declaringLeaves(toolchains), kind);

/**
 * The `gtb task` subcommands the toolchains register, keyed by name in name
 * order, which is the order `gtb task --help` lists them in. Two registrations
 * under one name throw: keyed into one object, the second would silently
 * replace the first.
 */
export const taskSubCommands = (toolchains: readonly Toolchain[]): SubCommandsDef => {
  const names = registrationsOf(toolchains).map(registrationName);
  const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  if (duplicates.length > 0) {
    throw new Error(`More than one task is registered as '${duplicates.join('\', \'')}'`);
  }
  const declaring = declaringLeaves(toolchains);

  return Object.fromEntries(registrationsOf(toolchains)
    .map((registration): readonly [string, TaskCommand] => [
      registrationName(registration),
      'commandFor' in registration
        ? registration.commandFor(reportsOf(declaring, registration.leaf.publishes))
        : registration.command,
    ])
    .toSorted(([left], [right]) => localeComparer(left, right)));
};

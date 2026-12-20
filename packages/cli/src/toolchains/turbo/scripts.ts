import path from 'node:path';
import { rootNames } from '#src/core/command-names.js';
import type { CliSource, WorkspacePackage } from '#src/core/discovery.js';
import { toPosixRelative } from '#src/core/paths.js';
import { localeComparer } from '#src/core/sort.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import { type Leaf, taskCommandName } from '#src/tasks/leaf.js';
import { rootAggregateTasks } from '#src/toolchains/turbo/aggregates.js';
import { workspaceTasks } from '#src/toolchains/turbo/config.js';
import type { TurboContext } from '#src/toolchains/turbo/context.js';
import { rootTaskKey } from '#src/toolchains/turbo/task.js';

/*
 * Self-hosted repos define gtb as a package.json script (shim to source).
 * Bare `gtb` only resolves node_modules/.bin — not sibling scripts — so
 * self-hosted must invoke the script via `pnpm run gtb`.
 */
const pathPrefix = 'gtb';
const workspacePrefix = 'pnpm run gtb';

const gtbPrefix = (cli: CliSource): string =>
  cli.kind === 'workspace' ? workspacePrefix : pathPrefix;

const taskCmd = (cli: CliSource, name: string): string =>
  `${gtbPrefix(cli)} ${taskCommandName} ${name}`;

const rootCmd = (cli: CliSource, name: string): string =>
  `${gtbPrefix(cli)} ${name}`;

// The alias `gtb sync` writes for an aggregate: `gtb turbo run <name>`
const aliasUnder = (prefix: string, name: string): string =>
  `${prefix} ${rootNames.turbo} run ${name}`;

const aliasCmd = (cli: CliSource, name: string): string => aliasUnder(gtbPrefix(cli), name);

const prefixes = [pathPrefix, workspacePrefix] as const;

/*
 * Every value `gtb sync` wrote for a command gtb has since removed, under
 * either CLI source's prefix, since a repo's CLI source can change after a
 * sync. The scripts would otherwise fail on a command that no longer exists.
 */
const retiredScriptValues: Readonly<Record<string, readonly string[]>> = {
  'deploy:skills': prefixes.flatMap(prefix => [
    `${prefix} ${taskCommandName} deploy:skills`,
    aliasUnder(prefix, 'deploy:skills'),
  ]),
};

/**
 * The scripts in a manifest that run a command gtb has removed, holding a
 * value `gtb sync` wrote for it, sorted. Anything else under the name was
 * written by hand and stays.
 */
export const retiredScripts = (scripts: Readonly<Record<string, string>>): readonly string[] =>
  Object.entries(scripts)
    .filter(([name, value]) => retiredScriptValues[name]?.includes(value) === true)
    .map(([name]) => name)
    .toSorted(localeComparer);

const packageScripts = (
  leaves: readonly Leaf[],
  caps: WorkspacePackage,
  cli: CliSource,
): Record<string, string> => Object.fromEntries(
  leaves
    .filter(leaf => leaf.appliesTo(caps))
    .map(leaf => [leaf.name, taskCmd(cli, leaf.name)]),
);

/**
 * Generates the gtb shim script for self-hosted packages.
 */
const gtbShim = (pkgDir: string, cliDir: string): string => {
  const bin = path.posix.join(toPosixRelative(pkgDir, cliDir), 'bin/gtb.ts');

  return `node ${bin}`;
};

/**
 * Generates per-package scripts from capabilities. A workspace CLI adds the
 * `gtb` shim the other scripts run it from source through.
 */
export const generatePackageScripts = (
  leaves: readonly Leaf[],
  caps: WorkspacePackage,
  cli: CliSource,
): Record<string, string> => {
  const scripts = packageScripts(leaves, caps, cli);
  if (cli.kind === 'workspace') {
    scripts['gtb'] = gtbShim(caps.dir, cli.dir);
  }

  return scripts;
};

/**
 * Root-leaf scripts — leaf tasks turbo dispatches at the workspace root
 * via `//#<task>`. Distinct from alias scripts (which delegate to turbo)
 * and from required scripts like `prepare`/`verify`. Generated at sync
 * time so workspace-shape inputs (package globs) are baked in.
 */
const rootLeafScripts = ({ graph }: TurboContext): Record<string, string> => {
  const { discovery, leaves } = graph;

  return Object.fromEntries(
    leaves
      .filter(leaf => graph.appliesAtRoot(leaf.name))
      .map(leaf => [
        leaf.name,
        [taskCmd(discovery.cli, leaf.name), ...(leaf.root?.args?.(discovery) ?? [])]
          .join(' '),
      ]),
  );
};

/**
 * Required root scripts — validated by `gtb verify`.
 */
const requiredRootScripts = (turbo: TurboContext): Readonly<Record<string, string>> => ({
  [rootNames.prepare]: rootCmd(turbo.graph.discovery.cli, rootNames.prepare),
  [rootNames.verify]: rootCmd(turbo.graph.discovery.cli, rootNames.verify),
  ...rootLeafScripts(turbo),
});

/*
 * The aggregates the root carries as `//#` tasks of its own. A root script
 * of the same name becomes that task's command, so an alias calling turbo
 * would re-enter the run and trip turbo's `recursive_turbo_invocations`
 * guard, and any other script would run in place of the aggregate.
 */
const rootAggregateNames = ({ graph }: TurboContext): readonly string[] => {
  const keys = new Set(rootAggregateTasks(graph).map(([key]) => key));

  return Object.values(Aggregate).filter(name => keys.has(rootTaskKey(name)));
};

/**
 * Optional turbo alias scripts — generated by `gtb sync`, not validated.
 * Monorepo-only; see {@link forbiddenRootScripts} for why single-package
 * repos get none.
 *
 * Aliases route through `gtb turbo` rather than `turbo` directly so the
 * PATH normalization it applies (absolute entries only, so turbo's
 * package-manager lookup survives the cwd change it makes per task)
 * covers every alias.
 */
const aliasRootScripts = (turbo: TurboContext): Record<string, string> => {
  const cmd = (name: string): string => aliasCmd(turbo.graph.discovery.cli, name);
  const declared = new Set(workspaceTasks(turbo).map(([key]) => key));
  const rootCarried = new Set(rootAggregateNames(turbo));
  const isDeclared = (name: string): boolean => declared.has(name) && !rootCarried.has(name);
  const aliases = [
    Aggregate.check,
    Aggregate.buildCi,
    Aggregate.coverageMerge,
    Aggregate.pack,
    Aggregate.testE2e,
    Aggregate.testSlow,
    Aggregate.build,
  ].filter(isDeclared);

  return Object.fromEntries(aliases.map(name => [name, cmd(name)]));
};

/**
 * Root script names a repo must not define. In a single-package repo these
 * are the aggregate tasks whose alias scripts only a monorepo can carry; in a
 * monorepo, the aggregates the root carries as `//#` tasks of its own, whose
 * command a same-named root script would become.
 *
 * Restricted to the {@link Aggregate} names because only they are
 * command-less.
 *
 * In a monorepo whose root carries no `//#check`, the alias is inert to
 * turbo: `check` is a *package* task, so `turbo run check` fans out to the
 * packages and never reaches the root's `check` script. In a single-package
 * repo the root IS the package, and a monorepo root carrying `//#check` runs
 * that task itself, so turbo resolves the aggregate to the root script, which
 * re-invokes turbo — and turbo aborts the run with its
 * `recursive_turbo_invocations` guard. The loop is real rather than a
 * heuristic false positive, so no rewriting of the alias escapes it:
 * dispatching to the leaf tasks (`gtb turbo run typecheck:ts …`) still trips
 * the guard, a `command` on the task doesn't lift it, and a turbo-free alias
 * would run *in addition to* the aggregate's dependencies. Such repos
 * therefore dispatch these aggregates directly (`gtb turbo run check`); only
 * the leaf scripts, which call `gtb task` and never turbo, are generated.
 *
 * `gtb sync` deletes the ones still holding the alias it once wrote
 * ({@link staleAliasScripts}), and `gtb verify` reports any other script
 * under these names for the author to delete.
 */
export const forbiddenRootScripts = (turbo: TurboContext): readonly string[] => {
  if (turbo.graph.discovery.isMonorepo) {
    return rootAggregateNames(turbo).toSorted(localeComparer);
  }
  const aggregates = new Set<string>(Object.values(Aggregate));

  return Object.keys(aliasRootScripts(turbo))
    .filter(name => aggregates.has(name))
    .toSorted(localeComparer);
};

/*
 * Every alias `gtb sync` has written for an aggregate: bare `turbo run` from
 * before the `gtb turbo` wrapper, then the wrapper under either CLI source's
 * prefix, since a repo's CLI source can change after a sync.
 */
const writtenAliases = (name: string): readonly string[] => [
  `turbo run ${name}`,
  aliasUnder(pathPrefix, name),
  aliasUnder(workspacePrefix, name),
];

/**
 * The {@link forbiddenRootScripts} in a root manifest that still hold an
 * alias `gtb sync` once wrote for them, sorted. Sync wrote these, so sync can
 * delete them; any other value under a forbidden name is the author's.
 */
export const staleAliasScripts = (
  turbo: TurboContext,
  scripts: Readonly<Record<string, string>>,
): readonly string[] =>
  forbiddenRootScripts(turbo)
    .filter(name => writtenAliases(name).includes(scripts[name] ?? ''));

/**
 * Generates all root-level scripts (required + optional aliases).
 */
export const generateRootScripts = (turbo: TurboContext): Record<string, string> => ({
  ...(turbo.graph.discovery.isMonorepo && aliasRootScripts(turbo)),
  ...requiredRootScripts(turbo),
});

/*
 * What composes one command with another in a shell: separators, pipes,
 * redirects and substitution. A quoted argument holding one is misread as
 * composition, which only keeps a script that could have gone.
 */
const shellComposition: readonly string[] = [';', '&', '|', '<', '>', '`', '$', '(', ')', '\n'];

/*
 * Whether a script runs the leaf of its name the way `gtb sync` writes it,
 * arguments allowed. Anything composed around that command is a step gtb
 * never wrote.
 */
const isLeafInvocation = (cli: CliSource, name: string, value: string): boolean => {
  const command = taskCmd(cli, name);

  const args = value.slice(command.length);

  return value === command || (value.startsWith(`${command} `) &&
    shellComposition.every(char => !args.includes(char)));
};

/**
 * The scripts in a manifest that run a leaf no longer applying to it, sorted.
 *
 * Such a script still runs. A leaf with nothing left to act on fails or
 * reports a pass, and one another leaf supersedes runs beside its
 * replacement, both writing the same output. A script counts only where its
 * name is a leaf's and its value invokes that leaf in the shape `gtb sync`
 * writes; anything else under the name was written by hand and stays.
 */
export const staleLeafScripts = (
  leaves: readonly Leaf[],
  scripts: Readonly<Record<string, string>>,
  expected: Readonly<Record<string, string>>,
  cli: CliSource,
): readonly string[] => {
  const leafNames = new Set(leaves.map(leaf => leaf.name));

  return Object.entries(scripts)
    .filter(([name, value]) =>
      leafNames.has(name) && !Object.hasOwn(expected, name) && isLeafInvocation(cli, name, value))
    .map(([name]) => name)
    .toSorted(localeComparer);
};

/**
 * Generates only required root scripts for drift validation.
 */
export const generateRequiredRootScripts = (turbo: TurboContext): Record<string, string> =>
  ({ ...requiredRootScripts(turbo) });

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readConfig } from '@changesets/config';
import { type Packages, getPackages } from '@manypkg/get-packages';
import { defineCommand } from 'citty';
import { parseIgnoreArgs } from '#src/codegen/commands/verify.js';
import { rootNames } from '#src/core/command-names.js';
import { type WorkspacePackage, discoverWorkspace } from '#src/core/discovery.js';
import { type Logger, createLogger } from '#src/core/logger.js';
import { type ExecResult, type Execute, execute } from '#src/core/process.js';
import {
  type CrateConsumer,
  checkWorkspaceInheritanceGate,
} from '#src/release/cargo-workspace-gate.js';
import {
  type CatalogConsumer,
  diffCatalogs,
  findUncoveredCatalogChanges,
  formatCatalogFinding,
  parseCatalogs,
  parseChangesetPackages,
} from '#src/release/catalog-gate.js';
import { checkChangesetStatus } from '#src/release/changesets.js';
import { type WorkspaceCrate, readWorkspaceCrates } from '#src/release/workspace-crates.js';
import { capabilities } from '#src/toolchains/index.js';
import { published } from '#src/toolchains/npm/capabilities.js';
import { catalogDependenciesOf } from '#src/toolchains/npm/manifest.js';
import { cargoManifestFile } from '#src/toolchains/rust/manifest.js';

const workspaceFileName = 'pnpm-workspace.yaml';
const changesetDirName = '.changeset';
const defaultBaseRef = 'origin/main';
const noMergeBaseExitCode = 1;

const toCatalogConsumer = (pkg: WorkspacePackage): CatalogConsumer => ({
  catalogDependencies: catalogDependenciesOf(pkg),
  isPublished: pkg.capabilities.has(published),
  name: pkg.name,
});

const toCrateConsumer = (crate: WorkspaceCrate): CrateConsumer => ({
  inherited: crate.inherited,
  isPublished: crate.package.packageJson.private !== true,
  name: crate.package.packageJson.name,
});

/**
 * Everything {@link checkCatalogGate} needs, already read from disk and git.
 */
export interface CheckCatalogGateInputs {
  /**
   * `pnpm-workspace.yaml` as of HEAD's merge base with the base ref, or `''`
   * when that commit predates the file.
   */
  readonly baseWorkspace: string;
  /**
   * Raw contents of every pending changeset.
   */
  readonly changesetSources: readonly string[];
  readonly headWorkspace: string;
  readonly ignored: ReadonlySet<string>;
  readonly packages: readonly CatalogConsumer[];
}

/**
 * The pure core of the gate: reports one drift line per published package that
 * a catalog change reaches with no changeset releasing it. An empty result
 * means no drift.
 */
export const checkCatalogGate = (
  inputs: CheckCatalogGateInputs,
): readonly string[] => {
  const changes = diffCatalogs(
    parseCatalogs(inputs.baseWorkspace),
    parseCatalogs(inputs.headWorkspace),
  );
  if (changes.length === 0) {
    return [];
  }
  const covered = new Set(inputs.changesetSources.flatMap(parseChangesetPackages));

  return findUncoveredCatalogChanges({
    changes,
    covered,
    ignored: inputs.ignored,
    packages: inputs.packages,
  }).map(formatCatalogFinding);
};

/*
 * Only an absent path earns a reader's empty default. Any other failure hides
 * real state: an unreadable workspace file reads as an empty catalog and
 * passes, and an unreadable `.changeset` drops the changesets covering a bump.
 */
const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

const orWhenAbsent = <T>(read: () => T, absent: T): T => {
  try {
    return read();
  } catch (error) {
    if (isNotFound(error)) {
      return absent;
    }
    throw error;
  }
};

/**
 * Package names the changesets config already excludes from releases. They
 * can't be covered by a changeset, so the gate must not demand one.
 *
 * Read through changesets' own config loader, because it resolves `ignore`
 * entries as ordered globs (negation included) against the workspace's
 * package names. A copy of that matching would drift from the releases it has
 * to agree with. `packages` carries the crates too, as it does for
 * `gtb version`, since the loader would otherwise match only npm's.
 */
const readConfiguredIgnores = async (
  rootDir: string,
  packages: Packages,
): Promise<readonly string[]> => {
  let result: Awaited<ReturnType<typeof readConfig>>;
  try {
    result = await readConfig(rootDir, packages);
  } catch (error) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }
  if (result.errors !== undefined) {
    throw new Error(`invalid changesets config: ${result.errors.join('; ')}`);
  }

  return result.config.ignore;
};

const readChangesetSources = (rootDir: string): readonly string[] => {
  const dir = path.join(rootDir, changesetDirName);

  return orWhenAbsent<readonly string[]>(() => readdirSync(dir), [])
    .filter(name => name.endsWith('.md') && name.toLowerCase() !== 'readme.md')
    .map(name => readFileSync(path.join(dir, name), 'utf8'));
};

const readHeadWorkspace = (rootDir: string): string =>
  orWhenAbsent(() => readFileSync(path.join(rootDir, workspaceFileName), 'utf8'), '');

/**
 * Side-effecting git and changesets access, injected so the orchestration
 * stays testable.
 */
export interface CatalogGateDeps {
  /**
   * Fails when a versionable package changed since `base` with no changeset,
   * as `changeset status --since` does.
   */
  readonly checkStatus: (cwd: string, base: string) => Promise<void>;
  /**
   * Runs git, and cargo where the root holds a Cargo workspace.
   */
  readonly execute: Execute;
}

const defaultDeps: CatalogGateDeps = {
  checkStatus: (cwd, base) => checkChangesetStatus(cwd, base, createLogger(), execute),
  execute,
};

/**
 * Reads `file`, a path under the workspace root, as of HEAD's merge base with
 * the base ref.
 *
 * A base that genuinely predates the file resolves to `''` (every entry the
 * gate reads from it then reads as newly added), but any *other* git failure
 * throws rather than being folded into that same empty answer. Collapsing the
 * two would turn a transient git error into a report that every entry in the
 * workspace just changed — the loudest possible false positive.
 */
export const readBaseFile = async (
  file: string,
  base: string,
  cwd: string,
  deps: CatalogGateDeps,
): Promise<string> => {
  /*
   * `-C` is what keeps the base revision and the head worktree in the same
   * repository. `execute` spawns without a `cwd`, so without this every git
   * call would read the process working directory while the rest of the gate
   * reads the discovered root — and a `--cwd` pointed elsewhere would diff two
   * unrelated workspaces, reporting every catalog entry as newly added.
   */
  const git = (args: readonly string[]): Promise<ExecResult> =>
    deps.execute('git', ['-C', cwd, ...args]);
  const resolved = await git(['rev-parse', '--verify', base]);
  if (resolved.exitCode !== 0) {
    throw new Error(
      `cannot resolve base ref '${base}' — fetch it before running this check`,
    );
  }
  /*
   * Read the base where this branch forked from it, not at its tip:
   * `changeset status` diffs from `git merge-base <base> HEAD`, and the two
   * halves of the check must measure the same change. At the tip, anything
   * that landed on the base after the fork reads as this branch undoing it.
   */
  const merged = await git(['merge-base', base, 'HEAD']);
  /*
   * Exit 1 is git's "no common ancestor", which a shallow clone produces.
   * Anything else (an unborn HEAD, a missing object) is a different failure,
   * and advice to fetch history would hide git's own diagnosis of it.
   */
  if (merged.exitCode === noMergeBaseExitCode) {
    throw new Error(
      `no merge base between '${base}' and HEAD — fetch enough history to connect them`,
    );
  }
  if (merged.exitCode !== 0) {
    throw new Error(`git merge-base ${base} HEAD failed: ${merged.stderr}`);
  }
  const forkPoint = merged.stdout;
  // Names the ref the caller passed as well as the commit actually read.
  const described = `${base} (${forkPoint})`;
  /*
   * `ls-tree` rather than `cat-file -e`, because only it separates the two
   * outcomes: an absent path is exit 0 with empty stdout, while a corrupt or
   * unreadable object is non-zero. `cat-file -e` collapses both into the same
   * non-zero, which would quietly reinstate the false positive below.
   *
   * Both lookups resolve the path from `cwd`, the workspace root, which is
   * where the head side reads the file. That root can sit below the git top
   * level, so a top-level path would read a different file, or none.
   * `ls-tree` pathspecs are cwd-relative by default, and `<rev>:./<path>` is
   * the cwd-relative form for `git show`.
   */
  const listed = await git(['ls-tree', '--name-only', forkPoint, '--', file]);
  if (listed.exitCode !== 0) {
    throw new Error(`git ls-tree ${described} failed: ${listed.stderr}`);
  }
  if (listed.stdout === '') {
    return '';
  }
  const shown = await git(['show', `${forkPoint}:./${file}`]);
  if (shown.exitCode !== 0) {
    throw new Error(`git show ${described}:./${file} failed: ${shown.stderr}`);
  }

  return shown.stdout;
};

/**
 * Reads `pnpm-workspace.yaml` as of HEAD's merge base with the base ref, as
 * {@link readBaseFile} does.
 */
export const readBaseWorkspace = (
  base: string,
  cwd: string,
  deps: CatalogGateDeps,
): Promise<string> => readBaseFile(workspaceFileName, base, cwd, deps);

/**
 * Options for {@link runChangesetCheck}.
 */
export interface RunChangesetCheckOptions {
  readonly base?: string;
  readonly cwd?: string;
  readonly ignored?: ReadonlySet<string>;
}

const checkCrates = async (
  rootDir: string,
  base: string,
  inputs: Pick<CheckCatalogGateInputs, 'changesetSources' | 'ignored'> & {
    readonly crates: readonly WorkspaceCrate[];
  },
  deps: CatalogGateDeps,
): Promise<readonly string[]> => {
  if (inputs.crates.length === 0) {
    return [];
  }

  return checkWorkspaceInheritanceGate({
    ...inputs,
    baseManifest: await readBaseFile(cargoManifestFile, base, rootDir, deps),
    crates: inputs.crates.map(toCrateConsumer),
    headManifest: readFileSync(path.join(rootDir, cargoManifestFile), 'utf8'),
  });
};

/**
 * Reads the workspace and git state, then applies the gates: changesets'
 * status check for the stock "a changeset exists" requirement, then
 * {@link checkCatalogGate} and {@link checkWorkspaceInheritanceGate} for the
 * root-level dependency changes it cannot see. All of them resolve the same
 * base ref, which is why they share one command.
 *
 * The status check runs first because its failure subsumes the others': with
 * no changesets present, every finding of theirs would be uncovered too, so
 * reporting both is redundant noise.
 */
export const runChangesetCheck = async (
  options: RunChangesetCheckOptions,
  deps: CatalogGateDeps = defaultDeps,
): Promise<readonly string[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: options.cwd ?? process.cwd() });
  const base = options.base ?? defaultBaseRef;
  await deps.checkStatus(discovery.rootDir, base);
  /*
   * The same crate reader `gtb version` and the status check use, which reads
   * none where the root holds no Cargo workspace, so a repository without one
   * never needs cargo or reads a `Cargo.toml`.
   */
  const npmPackages = await getPackages(discovery.rootDir);
  const crates = await readWorkspaceCrates(discovery.rootDir, npmPackages, deps.execute);
  const packages = {
    ...npmPackages,
    packages: [...npmPackages.packages, ...crates.map(crate => crate.package)],
  };
  const ignored = new Set([
    ...(await readConfiguredIgnores(discovery.rootDir, packages)),
    ...(options.ignored ?? []),
  ]);
  const changesetSources = readChangesetSources(discovery.rootDir);

  return [
    ...checkCatalogGate({
      baseWorkspace: await readBaseWorkspace(base, discovery.rootDir, deps),
      changesetSources,
      headWorkspace: readHeadWorkspace(discovery.rootDir),
      ignored,
      packages: discovery.packages.map(toCatalogConsumer),
    }),
    ...(await checkCrates(discovery.rootDir, base, { changesetSources, crates, ignored }, deps)),
  ];
};

/**
 * Parsed citty args for the `check` subcommand.
 */
export interface ChangesetCheckCommandArgs {
  readonly cwd?: string | undefined;
  readonly since?: string | undefined;
}

/**
 * Runs the gate and reports drift through the given logger. Returns the exit
 * code so the citty wrapper can set `process.exitCode` and tests can assert
 * without mutating process state.
 */
export const changesetCheckCommand = async (
  rawArgs: readonly string[],
  args: ChangesetCheckCommandArgs,
  logger: Logger,
  deps: CatalogGateDeps = defaultDeps,
): Promise<number> => {
  let drift: readonly string[];
  try {
    drift = await runChangesetCheck(
      {
        ...(args.since !== undefined && { base: args.since }),
        ...(args.cwd !== undefined && { cwd: args.cwd }),
        ignored: parseIgnoreArgs(rawArgs),
      },
      deps,
    );
  } catch (error) {
    /*
     * A hard failure (missing changeset, unresolvable base, unreadable git
     * object) is the gate's answer, not a crash — report it as a non-zero exit
     * rather than an unhandled rejection.
     */
    logger.error(error instanceof Error ? error.message : String(error));

    return 1;
  }

  if (drift.length === 0) {
    logger.info('changeset check passed — no uncovered catalog or Cargo workspace changes');

    return 0;
  }

  for (const message of drift) {
    logger.error(message);
  }
  logger.error('add a changeset that releases the packages above');

  return 1;
};

const check = defineCommand({
  args: {
    cwd: {
      alias: 'C',
      description: 'Workspace root directory (defaults to current working directory)',
      type: 'string',
    },
    ignore: {
      description: 'Skip a specific package',
      type: 'string',
    },
    since: {
      description: `Base ref to diff against (defaults to ${defaultBaseRef})`,
      type: 'string',
    },
  },
  meta: {
    description: 'Require a changeset for root dependency changes that reach published packages',
    name: 'check',
  },
  run: async ({ rawArgs, args }) => {
    const exitCode = await changesetCheckCommand(
      rawArgs,
      { cwd: args.cwd, since: args.since },
      createLogger(),
    );
    if (exitCode !== 0) {
      process.exitCode = exitCode;
    }
  },
});

/**
 * `gtb changeset` — changeset gates that `changeset status` cannot express.
 */
export const changeset = defineCommand({
  meta: {
    description: 'Changeset coverage checks',
    name: rootNames.changeset,
  },
  subCommands: { check },
});

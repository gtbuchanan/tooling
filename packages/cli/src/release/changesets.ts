import { realpathSync } from 'node:fs';
import path from 'node:path';
import { applyReleasePlan } from '@changesets/apply-release-plan';
import { assembleReleasePlan } from '@changesets/assemble-release-plan';
import { readConfig } from '@changesets/config';
import { getChangedFilesSince, getChangedPackagesSinceRef } from '@changesets/git';
import { readPreState } from '@changesets/pre';
import { readChangesets } from '@changesets/read';
import { shouldSkipPackage } from '@changesets/should-skip-package';
import type { Config } from '@changesets/types';
import { type Package, type Packages, getPackages } from '@manypkg/get-packages';
import picomatch from 'picomatch';
import type { Logger } from '#src/core/logger.js';
import type { Execute } from '#src/core/process.js';
import {
  stageCrates,
  updateCargoLock,
  writeBackCrates,
} from '#src/release/crate-versions.js';
import {
  type WorkspaceCrate,
  assertCratesReleasable,
  readWorkspaceCrates,
} from '#src/release/workspace-crates.js';

/*
 * The directory changesets keeps its config and pending changesets in, and
 * the one a changelog generator named in the config resolves from, as it
 * does for the changesets CLI installed in the repository.
 */
const changesetDirName = '.changeset';

/**
 * The workspace's packages and its validated changesets config.
 */
export interface ChangesetWorkspace {
  readonly config: Config;
  /**
   * The root Cargo workspace's member crates, each also among `packages`.
   */
  readonly crates: readonly WorkspaceCrate[];
  readonly packages: Packages;
}

/**
 * Reads the workspace's packages and changesets config, reporting what
 * changesets warns about in it and throwing on errors. The errors include a
 * versioned package depending on a skipped one, which `changeset version`
 * checks again only for its `--ignore` flag, one gtb never passes. The
 * packages include the root Cargo workspace's crates, so a changeset can
 * release one, and `execute` runs the cargo that reads them.
 */
export const readChangesetWorkspace = async (
  cwd: string,
  logger: Logger,
  execute: Execute,
): Promise<ChangesetWorkspace> => {
  const npmPackages = await getPackages(cwd);
  const crates = await readWorkspaceCrates(npmPackages.rootDir, npmPackages, execute);
  const packages = {
    ...npmPackages,
    packages: [...npmPackages.packages, ...crates.map(crate => crate.package)],
  };
  const { config, errors, warnings } = await readConfig(packages.rootDir, packages);
  for (const warning of warnings) {
    logger.error(`changesets config: ${warning}`);
  }
  if (errors !== undefined) {
    throw new Error(`invalid changesets config:\n- ${errors.join('\n- ')}`);
  }

  return { config, crates, packages };
};

type SkipOptions = Parameters<typeof shouldSkipPackage>[1];

const skipOptions = (config: Config): SkipOptions => ({
  allowPrivatePackages: config.privatePackages.version,
  ignore: config.ignore,
});

const isSkipped = (pkg: Package, config: Config): boolean =>
  shouldSkipPackage(pkg, skipOptions(config));

/**
 * Applies the pending changesets to the workspace, as `changeset version`
 * does: bumps each released package's version and the ranges naming it,
 * writes its changelog entry and consumes the changesets.
 *
 * A crate of the root Cargo workspace is released the same way, through a
 * `package.json` staged outside the repository for changesets to write, whose
 * version and moved requirements are then written into the `Cargo.toml`s
 * and the lockfile.
 *
 * gtb leaves committing to its caller, as changesets/action does, so a config
 * asking changesets to commit is refused rather than ignored.
 */
export const applyChangesets = async (
  cwd: string,
  logger: Logger,
  execute: Execute,
): Promise<void> => {
  const { config, crates, packages } = await readChangesetWorkspace(cwd, logger, execute);
  if (config.commit !== false) {
    throw new Error('the changesets config sets commit, which gtb version does not do — ' +
      'set it to false and commit the release yourself');
  }

  const [changesets, preState] = await Promise.all([
    readChangesets(packages.rootDir),
    readPreState(packages.rootDir),
  ]);
  if (changesets.length === 0 && preState?.mode !== 'exit') {
    throw new Error('no unreleased changesets found');
  }

  const plan = assembleReleasePlan(changesets, packages, config, preState);
  assertCratesReleasable(crates, plan.releases);
  using staged = stageCrates(crates);
  const stagedByName = new Map(staged.crates
    .map(crate => [crate.package.packageJson.name, crate.package]));
  await applyReleasePlan(
    plan,
    {
      ...packages,
      packages: packages.packages.map(pkg => stagedByName.get(pkg.packageJson.name) ?? pkg),
    },
    config,
    undefined,
    path.join(packages.rootDir, changesetDirName),
  );
  if (writeBackCrates(packages.rootDir, staged).length > 0) {
    await updateCargoLock(packages.rootDir, execute);
  }
};

/*
 * Whether `file` counts as a change under `patterns`, as changesets reads
 * them: a pattern passes a file it matches, and a negated one after it
 * withdraws that.
 */
const isCountedChange = (file: string, patterns: readonly string[]): boolean =>
  patterns.reduce((isCounted, pattern) => (picomatch.scan(pattern).negated
    ? isCounted && picomatch(pattern)(file)
    : isCounted || picomatch(pattern)(file)), false);

interface Owner {
  readonly dir: string;
  readonly name: string;
}

// A file's package: the deepest one whose directory holds it, as changesets assigns
const ownerOf = (file: string, owners: readonly Owner[]): Owner | undefined =>
  owners
    .filter(({ dir }) => !path.relative(dir, file).startsWith('..'))
    .toSorted((left, right) => right.dir.length - left.dir.length)
    .at(0);

/*
 * The crates holding a file changed since `base`, which changesets' own
 * lookup misses: it reads its packages from `package.json` alone. A file
 * belongs to the deepest package holding it, crate or npm, and is matched
 * relative to it, as changesets does for a package's.
 *
 * cargo reports each crate's directory resolved through any symlink, while
 * git's paths keep the spelling of the root they were asked from, so both
 * sides are resolved against the root's real path.
 */
const changedCrateNames = async (
  packages: Packages,
  crates: readonly WorkspaceCrate[],
  base: string,
  patterns: readonly string[],
): Promise<readonly string[]> => {
  if (crates.length === 0) {
    return [];
  }

  const { rootDir } = packages;
  const realRoot = realpathSync(rootDir);
  const files = await getChangedFilesSince({ cwd: rootDir, fullPath: true, ref: base });
  const owners = packages.packages
    .map(({ dir, packageJson: { name } }) => ({ dir: realpathSync(dir), name }));
  const crateNames = new Set(crates.map(crate => crate.package.packageJson.name));
  const changed = files.map((file) => {
    const real = path.join(realRoot, path.relative(rootDir, file));
    const owner = ownerOf(real, owners);
    const relative = owner === undefined ? '' : path.relative(owner.dir, real);
    const isCounted = owner !== undefined && crateNames.has(owner.name) &&
      isCountedChange(relative.replaceAll('\\', '/'), patterns);

    return isCounted ? owner.name : undefined;
  });

  return [...new Set(changed.filter(name => name !== undefined))];
};

/**
 * Fails when a versionable package changed since `base` and no changeset
 * added since then releases anything, as `changeset status --since` does.
 * Asserts only that some changeset exists, not that one covers each changed
 * package, which is changesets' own semantics.
 */
export const checkChangesetStatus = async (
  cwd: string,
  base: string,
  logger: Logger,
  execute: Execute,
): Promise<void> => {
  const { config, crates, packages } = await readChangesetWorkspace(cwd, logger, execute);
  const [changesets, preState, changed, changedCrates] = await Promise.all([
    readChangesets(packages.rootDir, base),
    readPreState(packages.rootDir),
    getChangedPackagesSinceRef({
      changedFilePatterns: config.changedFilePatterns,
      cwd: packages.rootDir,
      ref: base,
    }),
    changedCrateNames(packages, crates, base, config.changedFilePatterns),
  ]);
  const plan = assembleReleasePlan(changesets, packages, config, preState);
  const changedNames = new Set([
    ...changed.map(({ packageJson }) => packageJson.name),
    ...changedCrates,
  ]);
  const isVersionable = packages.packages
    .some(pkg => changedNames.has(pkg.packageJson.name) && !isSkipped(pkg, config));
  if (isVersionable && plan.changesets.length === 0) {
    throw new Error('some packages have been changed but no changesets were found — ' +
      'run `changeset add`, or `changeset add --empty` for a change that releases nothing');
  }
};

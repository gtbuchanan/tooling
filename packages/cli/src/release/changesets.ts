import path from 'node:path';
import { applyReleasePlan } from '@changesets/apply-release-plan';
import { assembleReleasePlan } from '@changesets/assemble-release-plan';
import { readConfig } from '@changesets/config';
import { getChangedPackagesSinceRef } from '@changesets/git';
import { readPreState } from '@changesets/pre';
import { readChangesets } from '@changesets/read';
import { shouldSkipPackage } from '@changesets/should-skip-package';
import type { Config } from '@changesets/types';
import { type Package, type Packages, getPackages } from '@manypkg/get-packages';
import type { Logger } from '#src/core/logger.js';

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
  readonly packages: Packages;
}

/**
 * Reads the workspace's packages and changesets config, reporting what
 * changesets warns about in it and throwing on errors. The errors include a
 * versioned package depending on a skipped one, which `changeset version`
 * checks again only for its `--ignore` flag, one gtb never passes.
 */
export const readChangesetWorkspace = async (
  cwd: string,
  logger: Logger,
): Promise<ChangesetWorkspace> => {
  const packages = await getPackages(cwd);
  const { config, errors, warnings } = await readConfig(packages.rootDir, packages);
  for (const warning of warnings) {
    logger.error(`changesets config: ${warning}`);
  }
  if (errors !== undefined) {
    throw new Error(`invalid changesets config:\n- ${errors.join('\n- ')}`);
  }

  return { config, packages };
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
 * gtb leaves committing to its caller, as changesets/action does, so a config
 * asking changesets to commit is refused rather than ignored.
 */
export const applyChangesets = async (cwd: string, logger: Logger): Promise<void> => {
  const { config, packages } = await readChangesetWorkspace(cwd, logger);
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
  await applyReleasePlan(
    plan,
    packages,
    config,
    undefined,
    path.join(packages.rootDir, changesetDirName),
  );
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
): Promise<void> => {
  const { config, packages } = await readChangesetWorkspace(cwd, logger);
  const [changesets, preState, changed] = await Promise.all([
    readChangesets(packages.rootDir, base),
    readPreState(packages.rootDir),
    getChangedPackagesSinceRef({
      changedFilePatterns: config.changedFilePatterns,
      cwd: packages.rootDir,
      ref: base,
    }),
  ]);
  const plan = assembleReleasePlan(changesets, packages, config, preState);
  const changedNames = new Set(changed.map(({ packageJson }) => packageJson.name));
  const isVersionable = packages.packages
    .some(pkg => changedNames.has(pkg.packageJson.name) && !isSkipped(pkg, config));
  if (isVersionable && plan.changesets.length === 0) {
    throw new Error('some packages have been changed but no changesets were found — ' +
      'run `changeset add`, or `changeset add --empty` for a change that releases nothing');
  }
};

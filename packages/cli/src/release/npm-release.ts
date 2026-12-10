import { discoverWorkspace } from '#src/core/discovery.js';
import { readParsedManifest } from '#src/core/workspace.js';
import { type GithubReleaseDeps, publishReleases } from '#src/release/github-release.js';
import { capabilities } from '#src/toolchains/index.js';
import { published } from '#src/toolchains/npm/capabilities.js';

/**
 * Creates a GitHub release for every published npm package's current version,
 * idempotently: a tag that already has a release is skipped, so re-running on
 * an unchanged version is a no-op. `changeset publish` creates its release
 * tags only in the local clone and changesets/action (which would push them)
 * is not part of this pipeline — creating the release through the API lands
 * the tag on GitHub without a git push, mirroring the Pkl channel and keeping
 * the whole release reproducible from a local `gtb publish`. No assets: the
 * npm registry hosts the artifact; the release is the tag + notes.
 */
export const executePublishNpmReleases = async (deps: GithubReleaseDeps): Promise<void> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: deps.cwd });
  const packages = discovery.packages.filter(pkg => pkg.capabilities.has(published));
  if (packages.length === 0) {
    deps.logger.info('no published npm packages to release');

    return;
  }

  const pending = packages.map((pkg) => {
    const { name, version } = readParsedManifest(pkg.dir);
    if (name === undefined || version === undefined) {
      throw new Error(`${pkg.dir}: package.json is missing name or version`);
    }

    return { dir: pkg.dir, name, version };
  });
  await publishReleases(deps, pending, discovery.isMonorepo);
};

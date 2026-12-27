import { defineCommand } from 'citty';
import { rootNames } from '#src/core/command-names.js';
import { createLogger } from '#src/core/logger.js';
import { type RunOptions, execute, run } from '#src/core/process.js';
import { executePublishCrates } from '#src/release/crate-release.js';
import { githubReleaseDeps } from '#src/release/github-release.js';
import { executePublishNpmReleases } from '#src/release/npm-release.js';
import { executePublishPkl } from '#src/release/pkl-release.js';
import { executePublishWorkflows } from '#src/release/workflow-release.js';

/**
 * Injected side effects for {@link executePublish}.
 */
export interface PublishDeps {
  /**
   * Every channel releasing something other than an npm package, run in order
   * after the npm releases.
   */
  readonly nonNpmChannels: readonly (() => Promise<void>)[];
  readonly releaseNpm: () => Promise<void>;
  readonly run: (command: string, options?: RunOptions) => Promise<void>;
}

/**
 * Publishes every package for the current release: `changeset publish` to the
 * npm registry first (honoring the ambient OIDC trusted-publishing and
 * provenance env that CD sets on the step), then the GitHub releases for the
 * packages it published (which land the release tags — `changeset publish`
 * only creates tags in the local clone), then each non-npm channel. Every
 * step is idempotent — `changeset publish` skips versions already on the
 * registry, and both release channels skip tags that already have a release —
 * so CD runs this unconditionally and a local re-run resumes where a partial
 * failure left off.
 *
 * The channels ship to unrelated destinations, so a failing one must not
 * strand the others: each runs, and their failures surface together at the
 * end. `changeset publish` is the exception — it is the source of the versions
 * the channels release, so nothing follows a failure there.
 */
export const executePublish = async ({
  nonNpmChannels,
  releaseNpm,
  run: runCommand,
}: PublishDeps): Promise<void> => {
  await runCommand('pnpm', { args: ['exec', 'changeset', 'publish'] });
  const failures: unknown[] = [];
  for (const channel of [releaseNpm, ...nonNpmChannels]) {
    try {
      await channel();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, 'one or more release channels failed');
  }
};

/**
 * `gtb publish` — publishes all packages for the current release: npm via
 * changesets (plus per-package GitHub releases/tags), then every non-npm
 * channel: the Pkl packages ({@link executePublishPkl}), the reusable
 * workflows ({@link executePublishWorkflows}) and the Cargo crates
 * ({@link executePublishCrates}). A future channel adds its own
 * `executePublish*` to the list.
 */
export const publish = defineCommand({
  meta: {
    description: 'Publish all packages for the current release (idempotent)',
    name: rootNames.publish,
  },
  run: () => {
    const deps = githubReleaseDeps({ cwd: process.cwd(), execute, logger: createLogger() });

    return executePublish({
      nonNpmChannels: [
        () => executePublishPkl(deps),
        () => executePublishWorkflows(deps),
        () => executePublishCrates({ ...deps, env: process.env, fetch }),
      ],
      releaseNpm: () => executePublishNpmReleases(deps),
      run,
    });
  },
});

import { defineCommand } from 'citty';
import { type RunSyncOptions, runSync } from '#src/codegen/commands/sync.js';
import { rootNames } from '#src/core/command-names.js';
import { createLogger } from '#src/core/logger.js';
import { type RunOptions, execute, run } from '#src/core/process.js';
import { applyChangesets } from '#src/release/changesets.js';

/**
 * Injected side effects for {@link executeVersion}.
 */
export interface VersionDeps {
  readonly applyChangesets: () => Promise<void>;
  readonly run: (command: string, options?: RunOptions) => Promise<void>;
  readonly sync: (options: RunSyncOptions) => Promise<unknown>;
}

/**
 * Applies the pending changesets, as `changeset version` does, then a full
 * sync, so the version-stamped files it regenerates (a `PklProject` today)
 * land in the same changesets version commit/PR. Every other step rewrites
 * what a drift-free `main` already holds, so the sync needs no list of which
 * steps follow the version. Sequenced inside one command because
 * changesets/action runs its `version-script` input without a shell — a `&&`
 * chain in the workflow gets passed to changesets as bogus positional args
 * ("Too many arguments passed to changesets"), so the chaining has to live
 * here.
 *
 * Finally runs `hk fix` over the unstaged files, which are exactly what the
 * first two steps wrote. The changesets changelog generator indents every
 * continuation line of a summary, blank ones included, and changesets formats
 * the result only through the config's `format`, which gtb sync sets to
 * `false`, so without this a multi-paragraph changeset fails the release PR's
 * own pre-commit check. An unfixable finding fails here instead, in the run
 * that caused it.
 */
export const executeVersion = async ({
  applyChangesets: apply,
  run: runCommand,
  sync,
}: VersionDeps): Promise<void> => {
  await apply();
  await sync({});
  await runCommand('hk', { args: ['fix', '--unstaged'] });
};

/**
 * `gtb version` — CD's changesets version command: the pending changesets,
 * applied through changesets' library, followed by a full sync so any
 * version-stamped files land in the same version commit/PR, then `hk fix`
 * over what both wrote.
 */
export const version = defineCommand({
  meta: {
    description: 'Apply changesets version, sync, then hk fix',
    name: rootNames.version,
  },
  run: () => executeVersion({
    applyChangesets: () => applyChangesets(process.cwd(), createLogger(), execute),
    run,
    sync: runSync,
  }),
});

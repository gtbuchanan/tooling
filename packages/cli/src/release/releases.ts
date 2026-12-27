import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '#src/core/logger.js';
import type { Execute } from '#src/core/process.js';

/**
 * A planned release: one tag, its notes, any uploadable assets, and the
 * commit the tag should point at.
 */
export interface ReleasePlan {
  readonly assets?: readonly string[];
  readonly notes: string;
  readonly tag: string;
  readonly target: string;
}

/**
 * The outcome of a create: whether this call is what published the release.
 */
export type ReleaseOutcome = 'created' | 'exists';

/**
 * The forge a release channel creates its releases on.
 */
export interface ReleaseHost {
  /**
   * Creates the release, and its tag at the plan's `target`. A tag the forge
   * reports as already released resolves to `exists` rather than throwing:
   * that is the idempotent outcome every channel wants, and treating it as a
   * failure would turn a benign race with the listing into a failed run.
   */
  readonly create: (plan: ReleasePlan) => Promise<ReleaseOutcome>;
  /**
   * Every tag that already has a release, read in a single call. One listing
   * beats a lookup per package on both cost and blast radius: a release run
   * checks a tag for every published package, and each extra call is another
   * chance for a transient API failure to be mistaken for "no such release".
   * A failed listing throws rather than reporting an empty set: "the check
   * failed" must never be read as "nothing is released", which would send
   * every package on to a doomed create.
   */
  readonly releasedTags: () => Promise<ReadonlySet<string>>;
}

/**
 * What the release channels depend on, injected so the orchestration
 * (discover packages, skip-if-exists, create) is unit-testable without a
 * forge; the citty wrapper wires the real implementations. `cwd` is the
 * workspace being released.
 */
export interface ReleaseDeps {
  readonly cwd: string;
  readonly execute: Execute;
  readonly host: ReleaseHost;
  readonly logger: Logger;
}

/**
 * Release tag following changesets' own convention by repo shape: plain
 * `v<version>` for a single-package (root) repo, `<name>@<version>` for a
 * monorepo member (where the name disambiguates).
 */
export const releaseTag = (
  name: string,
  version: string,
  isMonorepo: boolean,
): string => (isMonorepo ? `${name}@${version}` : `v${version}`);

/**
 * Extracts a version's section from CHANGELOG.md content — the `## <version>`
 * heading's body up to the next `## ` (or EOF) — so the GitHub release notes
 * match what changesets writes for npm packages. Returns undefined when the
 * section is absent or empty.
 */
export const extractChangelogNotes = (
  changelog: string,
  version: string,
): string | undefined => {
  const lines = changelog.split('\n');
  const start = lines.findIndex(line => line.trim() === `## ${version}`);
  if (start === -1) {
    return undefined;
  }
  const after = lines.slice(start + 1);
  const end = after.findIndex(line => line.startsWith('## '));
  const section = (end === -1 ? after : after.slice(0, end)).join('\n').trim();

  return section === '' ? undefined : section;
};

/**
 * Reads the CHANGELOG.md section for the version, if any.
 */
export const releaseNotes = (
  pkgDir: string,
  version: string | undefined,
): string | undefined => {
  if (version === undefined) {
    return undefined;
  }
  try {
    return extractChangelogNotes(readFileSync(path.join(pkgDir, 'CHANGELOG.md'), 'utf8'), version);
  } catch {
    return undefined;
  }
};

/**
 * Resolves the commit a new release's tag should point at: the local HEAD.
 * Passing it explicitly matters for reproducibility — without it, a forge
 * targets the *remote default branch* HEAD, which is only coincidentally
 * right when publishing from a fresh CI checkout and silently wrong for a
 * local re-run on an older commit. Read in `deps.cwd`, the workspace being
 * released.
 */
export const resolveHeadSha = async (
  deps: Pick<ReleaseDeps, 'cwd' | 'execute'>,
): Promise<string> => {
  const { exitCode, stderr, stdout } = await deps.execute(
    'git',
    ['rev-parse', 'HEAD'],
    { cwd: deps.cwd },
  );
  if (exitCode !== 0) {
    throw new Error(`git rev-parse HEAD failed: ${stderr}`);
  }

  return stdout;
};

/**
 * A package pending release: its resolved identity (validated by the channel,
 * which knows its own manifest format) plus any uploadable assets.
 */
export interface PendingRelease {
  readonly assets?: readonly string[];
  readonly dir: string;
  readonly name: string;
  readonly version: string;
}

const skipMessage = (tag: string): string => `release ${tag} already exists — skipping`;

/**
 * Creates a release for each pending package, idempotently: a tag that
 * already has a release is skipped, so re-running on an unchanged version is
 * a no-op (and a run that died partway backfills on the next). The shared loop
 * for every release channel — tag convention, changelog notes, skip-if-exists,
 * HEAD targeting — so channels can't drift apart.
 *
 * One package's failure does not strand the rest: each is attempted, and the
 * failures are re-thrown together at the end. The packages are independent
 * releases, so stopping at the first would leave an arbitrary suffix of them
 * unreleased for a reason that had nothing to do with them.
 */
export const publishReleases = async (
  deps: ReleaseDeps,
  packages: readonly PendingRelease[],
  isMonorepo: boolean,
): Promise<void> => {
  const released = await deps.host.releasedTags();
  const target = await resolveHeadSha(deps);
  const failures: Error[] = [];
  for (const { assets, dir, name, version } of packages) {
    const tag = releaseTag(name, version, isMonorepo);
    if (released.has(tag)) {
      deps.logger.info(skipMessage(tag));
      continue;
    }
    try {
      const outcome = await deps.host.create({
        ...(assets !== undefined && { assets }),
        notes: releaseNotes(dir, version) ?? tag,
        tag,
        target,
      });
      deps.logger.info(outcome === 'created' ? `created release ${tag}` : skipMessage(tag));
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      deps.logger.error(failure.message);
      failures.push(failure);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, `failed to create ${String(failures.length)} release(s)`);
  }
};

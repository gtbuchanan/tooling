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
 * The outcome of a release: whether this run is what published it.
 */
export type ReleaseOutcome = 'created' | 'exists';

/**
 * A release the forge already holds for a tag.
 *
 * A draft carries its id, since a forge can hold more than one draft for a
 * tag: a draft has no tag in the repository until it is published, so
 * nothing refuses a second.
 */
export type ExistingRelease =
  | { readonly id: string; readonly kind: 'draft' }
  | { readonly kind: 'published' };

/**
 * Tag → every release the forge holds for it.
 */
export type ReleaseListing = ReadonlyMap<string, readonly ExistingRelease[]>;

/**
 * A draft this run created, addressed by the forge's id for it rather than
 * by its tag, which a draft someone else made can share.
 */
export interface DraftRelease {
  /**
   * Publishes the draft, creating its tag at the plan's `target` where the
   * tag doesn't exist yet. A tag the forge reports as already released
   * resolves to `exists` rather than throwing: that is the idempotent
   * outcome every channel wants, and treating it as a failure would turn a
   * benign race with the listing into a failed run.
   */
  readonly publish: () => Promise<ReleaseOutcome>;
  readonly upload: (assets: readonly string[]) => Promise<void>;
}

/**
 * The forge a release channel creates its releases on, in the steps every
 * release takes: a draft, its assets, then the publish that creates the tag.
 */
export interface ReleaseHost {
  /**
   * Creates a draft of the release, recording the plan's `target`.
   */
  readonly createDraft: (plan: ReleasePlan) => Promise<DraftRelease>;
  readonly deleteDraft: (id: string) => Promise<void>;
  /**
   * Every release the forge holds, drafts included, read in a single call.
   * One listing beats a lookup per package on both cost and blast radius: a
   * release run checks a tag for every published package, and each extra
   * call is another chance for a transient API failure to be mistaken for
   * "no such release". A failed listing throws rather than reporting none:
   * "the check failed" must never be read as "nothing is released".
   */
  readonly list: () => Promise<ReleaseListing>;
}

/**
 * Releases `plan`, given what the forge already holds for its tag: a draft,
 * then its assets, then the publish that creates the tag.
 *
 * A draft first because a published release can be immutable, its assets
 * fixed at the moment it is published, and because it is the order that never
 * shows anyone a release carrying half of what it ships.
 *
 * A draft already there is deleted rather than finished. A draft has no tag,
 * so whatever guards tag creation doesn't stop anyone able to write to the
 * repository from leaving one, with any notes, assets or commit, and nothing
 * about it proves a dead run of this channel made it. Deleting one loses
 * nothing for the same reason: this run recreates everything it held.
 */
/**
 * Whether a tag's releases include a published one, which leaves it released.
 */
export const isReleased = (existing: readonly ExistingRelease[]): boolean =>
  existing.some(({ kind }) => kind === 'published');

export const releaseOne = async (
  { host, logger }: Pick<ReleaseDeps, 'host' | 'logger'>,
  existing: readonly ExistingRelease[],
  plan: ReleasePlan,
): Promise<ReleaseOutcome> => {
  if (isReleased(existing)) {
    return 'exists';
  }
  for (const release of existing) {
    if (release.kind !== 'draft') {
      continue;
    }
    logger.info(`deleting a draft of ${plan.tag} this run did not make`);
    await host.deleteDraft(release.id);
  }
  const draft = await host.createDraft(plan);
  const assets = plan.assets ?? [];
  if (assets.length > 0) {
    await draft.upload(assets);
  }

  return draft.publish();
};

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
 * unreleased for a reason that had nothing to do with them. A channel that
 * read the listing to prepare its packages passes it as `read`, so the run
 * still reads one.
 */
export const publishReleases = async (
  deps: ReleaseDeps,
  packages: readonly PendingRelease[],
  isMonorepo: boolean,
  read?: ReleaseListing,
): Promise<void> => {
  const listing = read ?? await deps.host.list();
  const target = await resolveHeadSha(deps);
  const failures: Error[] = [];
  for (const { assets, dir, name, version } of packages) {
    const tag = releaseTag(name, version, isMonorepo);
    try {
      const outcome = await releaseOne(deps, listing.get(tag) ?? [], {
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

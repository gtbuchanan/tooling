import * as v from 'valibot';
import type {
  ReleaseDeps,
  ReleaseHost,
  ReleaseOutcome,
  ReleasePlan,
} from '#src/release/releases.js';

/**
 * What the GitHub host runs gh with. Commands go through `execute` rather
 * than `run`/`capture` because every decision here turns on *how* gh failed,
 * not merely that it did. gh runs in `cwd`, since it resolves the repository
 * it releases in from there.
 */
export type GithubDeps = Omit<ReleaseDeps, 'host'>;

const ReleaseListSchema = v.array(v.object({ tagName: v.string() }));

/*
 * Well above any plausible release count for one repo — high enough that the
 * listing is effectively complete, and a repo that does outgrow it degrades
 * safely: an unlisted tag is merely attempted, and the create recognizes
 * the resulting "already exists" as released.
 */
const releaseListLimit = '1000';

const listReleaseTags = async (
  deps: GithubDeps,
): Promise<ReadonlySet<string>> => {
  const { exitCode, stderr, stdout } = await deps.execute('gh', [
    'release',
    'list',
    '--limit',
    releaseListLimit,
    '--json',
    'tagName',
  ], { cwd: deps.cwd });
  if (exitCode !== 0) {
    throw new Error(`gh release list failed: ${stderr}`);
  }
  const releases = v.parse(ReleaseListSchema, JSON.parse(stdout));

  return new Set(releases.map(({ tagName }) => tagName));
};

/*
 * GitHub's 422 when a release already claims the tag ("Release.tag_name
 * already exists"), or when the tag is reserved by a *deleted* immutable
 * release ("tag_name was used by an immutable release") — a state no listing
 * can report. Anchored on the `tag_name` field so a same-worded failure about
 * something else (an asset of that name, say) still fails the release.
 */
const tagTakenPattern = /tag_name (?:already exists|already_exists|was used)/iv;

/*
 * gh also creates the tag server-side at `target`, so no git push is needed,
 * keeping the whole flow reproducible from a local `gtb publish`. Mirrors
 * changesets' release shape: title = tag, body = the changelog section.
 */
const createGithubRelease = async (
  deps: GithubDeps,
  plan: ReleasePlan,
): Promise<ReleaseOutcome> => {
  const { exitCode, stderr, stdout } = await deps.execute('gh', [
    'release',
    'create',
    plan.tag,
    '--target',
    plan.target,
    '--title',
    plan.tag,
    '--notes',
    plan.notes,
    ...(plan.assets ?? []),
  ], { cwd: deps.cwd });
  if (exitCode === 0) {
    deps.logger.info(stdout);

    return 'created';
  }
  if (tagTakenPattern.test(stderr)) {
    return 'exists';
  }

  throw new Error(`gh release create ${plan.tag} failed: ${stderr}`);
};

/**
 * The release host for a repository on GitHub, driven through gh.
 */
export const githubReleaseHost = (deps: GithubDeps): ReleaseHost => ({
  create: plan => createGithubRelease(deps, plan),
  releasedTags: () => listReleaseTags(deps),
});

/**
 * `deps` with the GitHub host, for the channels releasing on GitHub.
 */
export const githubReleaseDeps = (deps: GithubDeps): ReleaseDeps =>
  ({ ...deps, host: githubReleaseHost(deps) });

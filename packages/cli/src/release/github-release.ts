import path from 'node:path';
import * as v from 'valibot';
import type { ExecResult } from '#src/core/process.js';
import type {
  DraftRelease,
  ExistingRelease,
  ReleaseDeps,
  ReleaseHost,
  ReleaseListing,
  ReleaseOutcome,
  ReleasePlan,
} from '#src/release/releases.js';

/**
 * What the GitHub host runs gh with. Commands go through `execute` rather
 * than `run`/`capture` because every decision here turns on *how* gh failed,
 * not merely that it did. gh runs in `cwd`, since it resolves the repository
 * it releases in from there, as it fills in `{owner}` and `{repo}`.
 */
export type GithubDeps = Omit<ReleaseDeps, 'host'>;

const releasesEndpoint = 'repos/{owner}/{repo}/releases';

/*
 * Pages of releases rather than releases, because `--slurp` wraps each
 * page's array in an outer one instead of concatenating them.
 */
const ListedReleaseSchema = v.looseObject({
  draft: v.boolean(),
  id: v.number(),
  tag_name: v.string(),
});

const ReleasePagesSchema = v.array(v.array(ListedReleaseSchema));

const CreatedSchema = v.looseObject({ id: v.number(), upload_url: v.string() });

/*
 * The body gh prints on stdout when GitHub refuses a request, which carries
 * the refusal's field and code where gh's own message on stderr does not.
 */
const RefusedFieldSchema = v.looseObject({
  code: v.optional(v.string()),
  field: v.optional(v.string()),
  message: v.optional(v.string(), ''),
});

const RefusalSchema = v.looseObject({ errors: v.array(RefusedFieldSchema) });

const tryParseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/*
 * GitHub's 422 when a release already claims the tag, as its documented
 * `already_exists` code on the `tag_name` field, or when the tag is reserved
 * by a *deleted* immutable release, a state no listing can report. That one
 * is matched on its message, the only part of it reported runs show (e.g.
 * xerj-org/xerj#1050). Either way it names `tag_name`, so a refusal of
 * something else still fails the release.
 */
const isTagTaken = (stdout: string): boolean => {
  const refusal = v.safeParse(RefusalSchema, tryParseJson(stdout));

  return refusal.success && refusal.output.errors.some(({ code, field, message }) =>
    (field === 'tag_name' && code === 'already_exists') ||
    /tag_name was used by an immutable release/iv.test(message));
};

const gh = async (
  deps: GithubDeps,
  args: readonly string[],
  input?: object,
): Promise<ExecResult> => deps.execute('gh', args, {
  cwd: deps.cwd,
  ...(input !== undefined && { input: JSON.stringify(input) }),
});

const succeeded = (result: ExecResult, described: string): string => {
  if (result.exitCode !== 0) {
    throw new Error(`gh ${described} failed: ${result.stderr}`);
  }

  return result.stdout;
};

/*
 * The REST endpoint rather than `gh release list`, which reports no draft's
 * id. And a listing rather than a lookup by tag, because only a listing sees
 * a draft: it has no tag until it is published.
 */
const listReleases = async (deps: GithubDeps): Promise<ReleaseListing> => {
  const stdout = succeeded(
    await gh(deps, ['api', releasesEndpoint, '--paginate', '--slurp']),
    `api ${releasesEndpoint}`,
  );
  const releases = v.parse(ReleasePagesSchema, JSON.parse(stdout)).flat();
  const listing = new Map<string, ExistingRelease[]>();
  for (const release of releases) {
    const existing: ExistingRelease = release.draft
      ? { id: String(release.id), kind: 'draft' }
      : { kind: 'published' };
    listing.set(release.tag_name, [...(listing.get(release.tag_name) ?? []), existing]);
  }

  return listing;
};

/*
 * To the upload URL GitHub returned for this draft, through `gh api`, since
 * `gh release upload` finds a draft by its tag and a draft someone else made
 * can share it. The URL is an RFC 6570 template; its `{?name,label}` tail is
 * replaced by the one parameter needed.
 */
const upload = async (
  deps: GithubDeps,
  uploadUrl: string,
  assets: readonly string[],
): Promise<void> => {
  const base = uploadUrl.replace(/\{.*\}$/v, '');
  for (const asset of assets) {
    const url = `${base}?name=${encodeURIComponent(path.basename(asset))}`;
    succeeded(await gh(deps, [
      'api',
      '--method',
      'POST',
      url,
      '--header',
      'Content-Type: application/octet-stream',
      '--input',
      asset,
    ]), `api POST ${url}`);
  }
};

/*
 * The irreversible step, which creates the tag server-side, so no git push is
 * needed, keeping the whole flow reproducible from a local `gtb publish`.
 * `target_commitish` is sent again rather than left to the value the draft
 * stores, which GitHub documents as used while the tag is absent and nothing
 * more.
 */
const publish = async (
  deps: GithubDeps,
  id: number,
  target: string,
): Promise<ReleaseOutcome> => {
  const endpoint = `${releasesEndpoint}/${String(id)}`;
  const result = await gh(
    deps,
    ['api', '--method', 'PATCH', endpoint, '--input', '-'],
    { draft: false, target_commitish: target },
  );
  if (result.exitCode === 0) {
    return 'created';
  }
  if (isTagTaken(result.stdout)) {
    return 'exists';
  }

  throw new Error(`gh api PATCH ${endpoint} failed: ${result.stderr}`);
};

/*
 * Through the API rather than `gh release create`, whose answer is the
 * draft's URL rather than its id. Mirrors changesets' release shape: title =
 * tag, body = the changelog section.
 */
const createDraft = async (deps: GithubDeps, plan: ReleasePlan): Promise<DraftRelease> => {
  const stdout = succeeded(await gh(
    deps,
    ['api', '--method', 'POST', releasesEndpoint, '--input', '-'],
    {
      body: plan.notes,
      draft: true,
      name: plan.tag,
      tag_name: plan.tag,
      target_commitish: plan.target,
    },
  ), `api POST ${releasesEndpoint}`);
  const created = v.parse(CreatedSchema, JSON.parse(stdout));

  return {
    publish: () => publish(deps, created.id, plan.target),
    upload: assets => upload(deps, created.upload_url, assets),
  };
};

const deleteDraft = async (deps: GithubDeps, id: string): Promise<void> => {
  const endpoint = `${releasesEndpoint}/${id}`;
  succeeded(
    await gh(deps, ['api', '--method', 'DELETE', endpoint]),
    `api DELETE ${endpoint}`,
  );
};

/**
 * The release host for a repository on GitHub, driven through gh.
 */
export const githubReleaseHost = (deps: GithubDeps): ReleaseHost => ({
  createDraft: plan => createDraft(deps, plan),
  deleteDraft: id => deleteDraft(deps, id),
  list: () => listReleases(deps),
});

/**
 * `deps` with the GitHub host, for the channels releasing on GitHub.
 */
export const githubReleaseDeps = (deps: GithubDeps): ReleaseDeps =>
  ({ ...deps, host: githubReleaseHost(deps) });

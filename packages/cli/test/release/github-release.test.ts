import { faker } from '@faker-js/faker';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { ExecResult } from '#src/core/process.js';
import { githubReleaseHost } from '#src/release/github-release.js';
import { captureLogger, createTempDir } from '#test/helpers.js';

interface GhCall {
  readonly args: readonly string[];
  readonly input: unknown;
}

const ok = (stdout = ''): ExecResult => ({ exitCode: 0, stderr: '', stdout });

const failed = (stderr: string): ExecResult => ({ exitCode: 1, stderr, stdout: '' });

// A GitHub host whose gh answers every call with `answer`, recording each
const hostAnswering = (answer: (args: readonly string[]) => ExecResult = () => ok()) => {
  const calls: GhCall[] = [];
  const host = githubReleaseHost({
    cwd: createTempDir(),
    execute: (_command, args, options) => {
      const input = options?.input;
      calls.push({ args, input: input === undefined ? undefined : JSON.parse(input) });

      return Promise.resolve(answer(args));
    },
    logger: captureLogger().logger,
  });

  return { calls, host };
};

const tagOf = (): string => `${build.packageName()}@${build.semverVersion()}`;

const planOf = () => ({
  notes: faker.lorem.sentence(),
  tag: tagOf(),
  target: faker.git.commitSha(),
});

const releasesEndpoint = 'repos/{owner}/{repo}/releases';

const createdRelease = (id: number) => ({
  id,
  upload_url: `https://uploads.github.com/repos/o/r/releases/${String(id)}/assets{?name,label}`,
});

const isCreate = (args: readonly string[]): boolean =>
  args.includes('POST') && args.includes(releasesEndpoint);

/*
 * A draft created on a host whose gh answers the create with `id`, and every
 * later call with `answer`; only the calls after the create are recorded.
 */
const draftAnswering = async (answer: (args: readonly string[]) => ExecResult = () => ok()) => {
  const id = Number(faker.string.numeric(8));
  const { calls, host } = hostAnswering(args =>
    (isCreate(args) ? ok(JSON.stringify(createdRelease(id))) : answer(args)));
  const plan = planOf();
  const draft = await host.createDraft(plan);
  calls.length = 0;

  return { calls, draft, id, plan };
};

const validationFailed = (...errors: readonly object[]): ExecResult => ({
  exitCode: 1,
  stderr: 'gh: Validation Failed (HTTP 422)',
  stdout: JSON.stringify({ errors, message: 'Validation Failed' }),
});

describe.concurrent('githubReleaseHost.list', () => {
  it('reads every page of the releases endpoint', async ({ expect }) => {
    const { calls, host } = hostAnswering(() => ok('[[]]'));

    await host.list();

    expect(calls.map(({ args }) => args)).toStrictEqual([
      ['api', releasesEndpoint, '--paginate', '--slurp'],
    ]);
  });

  it('reports a draft with its id', async ({ expect }) => {
    const tag = tagOf();
    const id = Number(faker.string.numeric(8));
    const release = { draft: true, id, tag_name: tag, target_commitish: faker.git.commitSha() };
    const { host } = hostAnswering(() => ok(JSON.stringify([[release]])));

    const listing = await host.list();

    expect(listing.get(tag)).toStrictEqual([{ id: String(id), kind: 'draft' }]);
  });

  it('reports a published release across pages', async ({ expect }) => {
    const tag = tagOf();
    const release = { draft: false, id: 1, tag_name: tag, target_commitish: 'main' };
    const { host } = hostAnswering(() => ok(JSON.stringify([[], [release]])));

    const listing = await host.list();

    expect(listing.get(tag)).toStrictEqual([{ kind: 'published' }]);
  });

  it('fails when the listing fails', async ({ expect }) => {
    const { host } = hostAnswering(() => failed('HTTP 503: Service unavailable'));

    await expect(host.list()).rejects.toThrow(/HTTP 503/v);
  });
});

describe.concurrent('githubReleaseHost.createDraft', () => {
  it('creates a draft recording the target', async ({ expect }) => {
    const plan = planOf();
    const { calls, host } = hostAnswering(() => ok(JSON.stringify(createdRelease(1))));

    await host.createDraft(plan);

    expect(calls).toStrictEqual([{
      args: ['api', '--method', 'POST', releasesEndpoint, '--input', '-'],
      input: {
        body: plan.notes,
        draft: true,
        name: plan.tag,
        tag_name: plan.tag,
        target_commitish: plan.target,
      },
    }]);
  });

  it('fails when the create fails', async ({ expect }) => {
    const { host } = hostAnswering(() => failed('HTTP 500: Internal server error'));

    await expect(host.createDraft(planOf())).rejects.toThrow(/HTTP 500/v);
  });
});

describe.concurrent('githubReleaseHost draft upload', () => {
  // By the draft's own upload URL, since a draft someone else made can share its tag
  it('uploads each asset to the draft it created', async ({ expect }) => {
    const { calls, draft, id } = await draftAnswering();
    const asset = `${faker.system.directoryPath()}/${build.packageName()}@1.0.0.zip`;
    const name = encodeURIComponent(asset.slice(asset.lastIndexOf('/') + 1));

    await draft.upload([asset]);

    expect(calls.map(({ args }) => args)).toStrictEqual([[
      'api',
      '--method',
      'POST',
      `https://uploads.github.com/repos/o/r/releases/${String(id)}/assets?name=${name}`,
      '--header',
      'Content-Type: application/octet-stream',
      '--input',
      asset,
    ]]);
  });

  it('fails when an upload fails', async ({ expect }) => {
    const { draft } = await draftAnswering(() => failed('HTTP 422: Validation Failed'));

    await expect(draft.upload([faker.system.filePath()])).rejects.toThrow(/HTTP 422/v);
  });
});

describe.concurrent('githubReleaseHost draft publish', () => {
  it('publishes the draft it created at the target', async ({ expect }) => {
    const { calls, draft, id, plan } = await draftAnswering();

    await draft.publish();

    expect(calls).toStrictEqual([{
      args: ['api', '--method', 'PATCH', `${releasesEndpoint}/${String(id)}`, '--input', '-'],
      input: { draft: false, target_commitish: plan.target },
    }]);
  });

  it('reports a published draft as created', async ({ expect }) => {
    const { draft } = await draftAnswering();

    await expect(draft.publish()).resolves.toBe('created');
  });

  it('reports a tag GitHub says is taken as existing', async ({ expect }) => {
    const { draft } = await draftAnswering(() =>
      validationFailed({ code: 'already_exists', field: 'tag_name', resource: 'Release' }));

    await expect(draft.publish()).resolves.toBe('exists');
  });

  it('reports a tag a deleted immutable release reserved as existing', async ({ expect }) => {
    /*
     * The messages GitHub returned in a reported run (xerj-org/xerj#1050);
     * no report shows the entries' other fields, so the fixture has none.
     */
    const { draft } = await draftAnswering(() => validationFailed(
      { message: 'Cannot create ref due to creations being restricted.' },
      { message: 'tag_name was used by an immutable release' },
      { message: 'Published releases must have a valid tag' },
    ));

    await expect(draft.publish()).resolves.toBe('exists');
  });

  it('fails on another error about the tag', async ({ expect }) => {
    const { draft } = await draftAnswering(() =>
      validationFailed({ code: 'invalid', field: 'tag_name', resource: 'Release' }));

    await expect(draft.publish()).rejects.toThrow(/HTTP 422/v);
  });

  it('fails on any other error', async ({ expect }) => {
    const { draft } = await draftAnswering(() => failed('HTTP 500: Internal server error'));

    await expect(draft.publish()).rejects.toThrow(/HTTP 500/v);
  });
});

describe.concurrent('githubReleaseHost.deleteDraft', () => {
  it('deletes the draft by its id', async ({ expect }) => {
    const id = faker.string.numeric(8);
    const { calls, host } = hostAnswering();

    await host.deleteDraft(id);

    expect(calls.map(({ args }) => args))
      .toStrictEqual([['api', '--method', 'DELETE', `${releasesEndpoint}/${id}`]]);
  });
});

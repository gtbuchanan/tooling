import { faker } from '@faker-js/faker';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import {
  type PendingRelease,
  type ReleaseDeps,
  type ReleasePlan,
  extractChangelogNotes,
  publishReleases,
  releaseOne,
  releaseTag,
} from '#src/release/releases.js';
import { captureLogger, createTempDir } from '#test/helpers.js';
import { type FakeReleaseHostOptions, fakeReleaseHost } from '#test/release/fake-release-host.js';

const planOf = (overrides: Partial<ReleasePlan> = {}): ReleasePlan => ({
  notes: faker.lorem.sentence(),
  tag: `${build.packageName()}@${build.semverVersion()}`,
  target: faker.git.commitSha(),
  ...overrides,
});

const release = async (plan: ReleasePlan, options: FakeReleaseHostOptions = {}) => {
  const fake = fakeReleaseHost(options);
  const listing = await fake.host.list();
  const outcome = await releaseOne(
    { host: fake.host, logger: captureLogger().logger },
    listing.get(plan.tag) ?? [],
    plan,
  );

  return { ...fake, outcome };
};

describe.concurrent(releaseOne, () => {
  it('uploads the assets to a draft before publishing it', async ({ expect }) => {
    const plan = planOf({ assets: [faker.system.filePath()] });

    const { events } = await release(plan);

    expect(events()).toStrictEqual([
      `create ${plan.tag}`,
      `upload ${plan.tag}`,
      `publish ${plan.tag}`,
    ]);
  });

  it('publishes a release without assets without uploading', async ({ expect }) => {
    const plan = planOf();

    const { events } = await release(plan);

    expect(events()).toStrictEqual([`create ${plan.tag}`, `publish ${plan.tag}`]);
  });

  it('publishes the release at the planned commit', async ({ expect }) => {
    const plan = planOf();

    const { published } = await release(plan);

    expect(published().map(({ tag, target }) => [tag, target]))
      .toStrictEqual([[plan.tag, plan.target]]);
  });

  it('reports the release as created', async ({ expect }) => {
    const { outcome } = await release(planOf());

    expect(outcome).toBe('created');
  });

  it('leaves a published tag alone', async ({ expect }) => {
    const plan = planOf();

    const { events, outcome } = await release(plan, { published: [plan.tag] });

    expect(events()).toStrictEqual([]);
    expect(outcome).toBe('exists');
  });

  /*
   * A draft has no tag, so the ruleset guarding tag creation doesn't stop
   * anyone with write access from leaving one, with whatever notes, assets
   * and commit they chose; finishing it would publish those.
   */
  it('replaces a draft already there', async ({ expect }) => {
    const plan = planOf();

    const { events } = await release(plan, { drafts: [plan.tag] });

    expect(events()).toStrictEqual([
      `delete ${plan.tag}`,
      `create ${plan.tag}`,
      `publish ${plan.tag}`,
    ]);
  });

  it('publishes the notes the plan carries over a draft already there', async ({ expect }) => {
    const plan = planOf();

    const { published } = await release(plan, { drafts: [plan.tag] });

    expect(published().map(({ notes }) => notes)).toStrictEqual([plan.notes]);
  });

  it('replaces duplicate drafts of the tag', async ({ expect }) => {
    const plan = planOf();

    const { releases } = await release(plan, { drafts: [plan.tag, plan.tag] });

    expect(releases().filter(({ tag }) => tag === plan.tag)).toHaveLength(1);
  });

  it('reports a tag the forge says is taken as existing', async ({ expect }) => {
    const plan = planOf();

    const { outcome } = await release(plan, { taken: [plan.tag] });

    expect(outcome).toBe('exists');
  });
});

/**
 * A package to release, identified by a generated name/version pair. `dir`
 * points at an empty temp dir, so the notes fall back to the tag.
 */
const pendingRelease = (): PendingRelease => ({
  dir: createTempDir(),
  name: build.scopedPackageName(),
  version: build.semverVersion(),
});

const tagOf = ({ name, version }: PendingRelease): string => `${name}@${version}`;

const depsWith = (options: FakeReleaseHostOptions = {}) => {
  const fake = fakeReleaseHost(options);
  const sha = faker.git.commitSha();
  const deps: ReleaseDeps = {
    cwd: createTempDir(),
    execute: (command, args) => Promise.resolve(command === 'git' && args[0] === 'rev-parse'
      ? { exitCode: 0, stderr: '', stdout: sha }
      : { exitCode: 1, stderr: 'unexpected call', stdout: '' }),
    host: fake.host,
    logger: captureLogger().logger,
  };

  return { ...fake, deps, sha };
};

describe.concurrent(publishReleases, () => {
  it('publishes only the releases the forge does not already hold', async ({ expect }) => {
    const released = pendingRelease();
    const pending = pendingRelease();
    const { deps, published } = depsWith({ published: [tagOf(released)] });

    await publishReleases(deps, [released, pending], true);

    expect(published().map(({ tag }) => tag)).toStrictEqual([tagOf(pending)]);
  });

  it('tags HEAD', async ({ expect }) => {
    const { deps, published, sha } = depsWith();

    await publishReleases(deps, [pendingRelease()], true);

    expect(published().map(({ target }) => target)).toStrictEqual([sha]);
  });

  it('fails loudly when the listing fails instead of assuming no releases', async ({ expect }) => {
    const { deps, events } = depsWith({ listFailure: 'HTTP 503: Service unavailable' });

    await expect(publishReleases(deps, [pendingRelease()], true)).rejects.toThrow(/HTTP 503/v);
    expect(events()).toStrictEqual([]);
  });

  it('releases the remaining packages after one fails, then throws', async ({ expect }) => {
    const failing = pendingRelease();
    const remaining = pendingRelease();
    const { deps, published } = depsWith({
      rejected: { [tagOf(failing)]: 'HTTP 500: Internal server error' },
    });

    await expect(publishReleases(deps, [failing, remaining], true))
      .rejects.toThrow(AggregateError);
    expect(published().map(({ tag }) => tag)).toStrictEqual([tagOf(remaining)]);
  });
});

describe.concurrent(releaseTag, () => {
  it('uses <name>@<version> for a monorepo member', ({ expect }) => {
    const name = build.scopedPackageName();
    const version = build.semverVersion();

    expect(releaseTag(name, version, true)).toBe(`${name}@${version}`);
  });

  it('uses a plain v<version> for a single-package repo', ({ expect }) => {
    const version = build.semverVersion();

    expect(releaseTag(build.scopedPackageName(), version, false)).toBe(`v${version}`);
  });
});

describe.concurrent(extractChangelogNotes, () => {
  const changelog = '# pkg\n\n## 1.2.0\n\n### Minor Changes\n\n- A change\n\n## 1.1.0\n\n- Older\n';

  it('extracts the section body up to the next heading', ({ expect }) => {
    expect(extractChangelogNotes(changelog, '1.2.0')).toBe('### Minor Changes\n\n- A change');
  });

  it('extracts the final section through end of file', ({ expect }) => {
    expect(extractChangelogNotes(changelog, '1.1.0')).toBe('- Older');
  });

  it('returns undefined when the version is absent', ({ expect }) => {
    expect(extractChangelogNotes(changelog, '9.9.9')).toBeUndefined();
  });

  it('returns undefined for an empty section', ({ expect }) => {
    expect(extractChangelogNotes('## 1.0.0\n\n## 0.9.0\n\n- x\n', '1.0.0')).toBeUndefined();
  });
});

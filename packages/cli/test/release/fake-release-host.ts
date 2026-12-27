import { faker } from '@faker-js/faker';
import type {
  DraftRelease,
  ExistingRelease,
  ReleaseHost,
  ReleasePlan,
} from '#src/release/releases.js';

/**
 * A release the fake host holds, draft or published.
 */
export interface FakeRelease {
  readonly assets: readonly string[];
  readonly id: string;
  readonly isDraft: boolean;
  readonly notes: string;
  readonly tag: string;
  readonly target: string;
}

/**
 * Options for {@link fakeReleaseHost}.
 */
export interface FakeReleaseHostOptions {
  /**
   * Tags with a draft before the run starts, one draft per entry.
   */
  readonly drafts?: readonly string[];
  /**
   * When set, listing fails with this message.
   */
  readonly listFailure?: string;
  /**
   * Tags already released before the run starts.
   */
  readonly published?: readonly string[];
  /**
   * Tags whose publish fails, mapped to the message it fails with.
   */
  readonly rejected?: Readonly<Record<string, string>>;
  /**
   * Tags the forge reports as taken when a draft of them is published.
   */
  readonly taken?: readonly string[];
}

/**
 * An in-memory {@link ReleaseHost}, and what was done to it.
 */
export interface FakeReleaseHost {
  /**
   * Each call made to the host, in order, as `<step> <tag>`.
   */
  readonly events: () => readonly string[];
  readonly host: ReleaseHost;
  /**
   * The releases published during the run, in order.
   */
  readonly published: () => readonly FakeRelease[];
  /**
   * Every release the host holds now, drafts included.
   */
  readonly releases: () => readonly FakeRelease[];
}

const seeded = (tag: string, target: string, isDraft: boolean): FakeRelease =>
  ({ assets: [], id: faker.string.numeric(8), isDraft, notes: tag, tag, target });

/**
 * A {@link ReleaseHost} holding its releases in memory, seeded from `options`.
 */
export const fakeReleaseHost = (options: FakeReleaseHostOptions = {}): FakeReleaseHost => {
  let releases: FakeRelease[] = [
    ...(options.published ?? []).map(tag => seeded(tag, faker.git.commitSha(), false)),
    ...(options.drafts ?? []).map(tag => seeded(tag, faker.git.commitSha(), true)),
  ];
  const events: string[] = [];
  const published: FakeRelease[] = [];
  const update = (id: string, change: Partial<FakeRelease>): FakeRelease => {
    const found = releases.find(release => release.id === id);
    if (found === undefined) {
      throw new Error(`no release ${id}`);
    }
    const changed = { ...found, ...change };
    releases = releases.map(release => (release.id === id ? changed : release));

    return changed;
  };
  const existingOf = (release: FakeRelease): ExistingRelease => (release.isDraft
    ? { id: release.id, kind: 'draft' }
    : { kind: 'published' });

  const tagOf = (id: string): string =>
    releases.find(release => release.id === id)?.tag ?? `<deleted ${id}>`;
  const draftOf = (id: string, tag: string, target: string): DraftRelease => ({
    publish: () => {
      events.push(`publish ${tag}`);
      const rejection = options.rejected?.[tag];
      if (rejection !== undefined) {
        return Promise.reject(new Error(rejection));
      }
      if (options.taken?.includes(tag) === true) {
        return Promise.resolve('exists');
      }
      published.push(update(id, { isDraft: false, target }));

      return Promise.resolve('created');
    },
    upload: (assets) => {
      events.push(`upload ${tag}`);
      update(id, { assets });

      return Promise.resolve();
    },
  });

  const host: ReleaseHost = {
    createDraft: (plan: ReleasePlan): Promise<DraftRelease> => {
      events.push(`create ${plan.tag}`);
      const release = { ...seeded(plan.tag, plan.target, true), notes: plan.notes };
      releases.push(release);

      return Promise.resolve(draftOf(release.id, plan.tag, plan.target));
    },
    deleteDraft: (id) => {
      events.push(`delete ${tagOf(id)}`);
      releases = releases.filter(release => release.id !== id);

      return Promise.resolve();
    },
    list: () => {
      if (options.listFailure !== undefined) {
        return Promise.reject(new Error(options.listFailure));
      }
      const listing = new Map<string, ExistingRelease[]>();
      for (const release of releases) {
        listing.set(release.tag, [...(listing.get(release.tag) ?? []), existingOf(release)]);
      }

      return Promise.resolve(listing);
    },
  };

  return {
    events: () => events,
    host,
    published: () => published,
    releases: () => releases,
  };
};

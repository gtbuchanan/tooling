import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localeComparer } from '#src/core/sort.js';
import type { CrateReleaseDeps, PublishableCrate } from '#src/release/crate-release.js';
import {
  type PendingRelease,
  isReleased,
  publishReleases,
  releaseTag,
} from '#src/release/releases.js';
import { binariesPackDestination } from '#src/toolchains/rust/commands/pack-binaries.js';

const archiveExtensions = ['.tar.gz', '.zip'];

const sumsName = 'SHA256SUMS';

/**
 * The binary archives among `files`, the names in `dist/packages/binaries/`,
 * that belong to `crate`'s version, sorted.
 * @remarks
 * Matched by the `<crate>-<version>-` prefix `pack:cargo:binaries` names them
 * with, so neither a crate whose name extends this one's nor this crate's
 * last version matches.
 */
export const binaryArchivesOf = (
  files: readonly string[],
  { name, version }: Pick<PublishableCrate, 'name' | 'version'>,
): readonly string[] =>
  files
    .filter(file => file.startsWith(`${name}-${version}-`) &&
      archiveExtensions.some(extension => file.endsWith(extension)))
    .toSorted(localeComparer);

/**
 * A `SHA256SUMS` file listing each archive's digest, in the format
 * `sha256sum --check` reads.
 */
export const sha256Sums = (archives: readonly { data: Uint8Array; name: string }[]): string =>
  archives
    .map(({ data, name }) => `${createHash('sha256').update(data).digest('hex')}  ${name}\n`)
    .join('');

/**
 * The files in `dist/packages/binaries/`, or none where `pack` wrote none.
 */
const listArchives = (cwd: string): readonly string[] => {
  try {
    return readdirSync(path.join(cwd, binariesPackDestination));
  } catch {
    return [];
  }
};

/**
 * A crate's release as the channel prepared it: ready, with its assets, or
 * failed with why.
 */
type PreparedRelease =
  | { readonly error: Error; readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly release: PendingRelease };

/*
 * The sums go to a directory of the crate's own under dist/release/, since
 * a release names each asset by its file name and every crate's is
 * SHA256SUMS.
 */
const withArchives = (
  cwd: string,
  crate: PublishableCrate,
  archives: readonly string[],
): PendingRelease => {
  const sources = archives.map(file => path.join(cwd, binariesPackDestination, file));
  const sums = path.join(cwd, 'dist', 'release', `${crate.name}-${crate.version}`, sumsName);
  mkdirSync(path.dirname(sums), { recursive: true });
  writeFileSync(sums, sha256Sums(archives.map((name, index) =>
    ({ data: readFileSync(sources[index] ?? ''), name }))));

  return { ...crate, assets: [...sources, sums] };
};

/*
 * A crate that ships binary archives and has none to attach can't be
 * released, since a published release may be immutable.
 */
const archiveProblemOf = (
  files: readonly string[],
  crate: PublishableCrate,
): Error | undefined => {
  const { archive } = crate;
  if (archive.kind === 'invalid') {
    return new Error(archive.message);
  }

  return archive.kind === 'archived' && binaryArchivesOf(files, crate).length === 0
    ? new Error(`no binary archives for ${crate.name}@${crate.version} in ` +
      `${binariesPackDestination}; run pack first`)
    : undefined;
};

/**
 * The `crates` whose binary archives, where they ship them, are in
 * `dist/packages/binaries/` to release.
 */
export const archivesReady = (
  cwd: string,
  crates: readonly PublishableCrate[],
): readonly PublishableCrate[] => {
  const files = listArchives(cwd);

  return crates.filter(crate => archiveProblemOf(files, crate) === undefined);
};

// A crate's release, with its binary archives and their sums as assets where it ships them
const prepareRelease = (
  cwd: string,
  files: readonly string[],
  crate: PublishableCrate,
): PreparedRelease => {
  const problem = archiveProblemOf(files, crate);
  if (problem !== undefined) {
    return { error: problem, kind: 'failed' };
  }

  return crate.archive.kind === 'archived'
    ? { kind: 'ready', release: withArchives(cwd, crate, binaryArchivesOf(files, crate)) }
    : { kind: 'ready', release: crate };
};

const asError = (error: unknown): Error =>
  (error instanceof Error ? error : new Error(String(error)));

/**
 * Creates each crate's `<crate>@<version>` release, its binary archives and
 * their sums attached where it ships them.
 * @remarks
 * Each crate's failure to prepare is its own, so the rest are still
 * released, and every failure surfaces together. A crate already released
 * needs no archives, so a run without `pack` that backfills another
 * crate's release doesn't fail on it.
 */
export const releaseCrates = async (
  deps: CrateReleaseDeps,
  crates: readonly PublishableCrate[],
): Promise<void> => {
  const listing = await deps.host.list();
  const files = listArchives(deps.cwd);
  const prepared = crates.map((crate): PreparedRelease =>
    (isReleased(listing.get(releaseTag(crate.name, crate.version, true)) ?? [])
      ? { kind: 'ready', release: crate }
      : prepareRelease(deps.cwd, files, crate)));
  const failures = prepared.flatMap(result => (result.kind === 'failed' ? [result.error] : []));
  const ready = prepared.flatMap(result => (result.kind === 'ready' ? [result.release] : []));
  for (const error of failures) {
    deps.logger.error(error.message);
  }
  try {
    if (ready.length > 0) {
      await publishReleases(deps, ready, true, listing);
    }
  } catch (error) {
    failures.push(asError(error));
  }
  if (failures.length === 1) {
    throw failures[0] ?? new Error('releasing the crates failed');
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, `failed to release ${String(failures.length)} crate(s)`);
  }
};

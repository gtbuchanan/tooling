import { gzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { type TarFileInput, createTar } from 'nanotar';

/**
 * One file an archive holds.
 */
export interface ArchiveEntry {
  readonly data: Uint8Array;
  readonly isExecutable: boolean;
  /**
   * Its path in the archive, `/`-separated.
   */
  readonly name: string;
}

/*
 * Every entry takes the same date, so an archive built twice from the same
 * files is the same bytes. A zip's DOS date can't reach before 1980, so
 * both formats take its earliest. fflate writes a zip's date from local
 * time, so the zip's is built in local time too.
 */
const epochYear = 1980;

const executableMode = 0o755;

const fileMode = 0o644;

const modeOf = ({ isExecutable }: ArchiveEntry): number =>
  (isExecutable ? executableMode : fileMode);

const octalRadix = 8;

// A tar header holds a name of up to 100 bytes, and nanotar cuts a longer one short
const maxTarName = 100;

const encoder = new TextEncoder();

const tarFileOf = (entry: ArchiveEntry): TarFileInput => {
  if (encoder.encode(entry.name).length > maxTarName) {
    throw new Error(`${entry.name} is too long for a tar archive`);
  }

  return {
    attrs: {
      gid: 0,
      group: '',
      mode: modeOf(entry).toString(octalRadix),
      mtime: Date.UTC(epochYear, 0, 1),
      uid: 0,
      user: '',
    },
    data: entry.data,
    name: entry.name,
  };
};

/**
 * A gzipped tar of `entries`, each owned by root and dated to the start of
 * 1980, so the same entries always give the same bytes.
 * @remarks
 * A name over the 100 bytes a tar header holds throws. gzip's own header
 * stays undated, as `node:zlib` writes it.
 */
export const tarGz = (entries: readonly ArchiveEntry[]): Uint8Array =>
  gzipSync(createTar(entries.map(tarFileOf)), { level: 9 });

/*
 * A zip made on Unix keeps the entry's mode, a regular file's, in the high
 * half of its external attributes.
 */
const unixHost = 3;

const attributeShift = 16;

const regularFile = 0o10_0000;

const attributesOf = (entry: ArchiveEntry): number =>
  ((regularFile | modeOf(entry)) << attributeShift) >>> 0;

/**
 * A zip archive of `entries`, each dated to the start of 1980, so the same
 * entries always give the same bytes.
 * @remarks
 * Each entry records a Unix mode, so a binary extracted outside Windows
 * stays executable.
 */
export const zip = (entries: readonly ArchiveEntry[]): Uint8Array =>
  zipSync(Object.fromEntries(entries.map(entry => [
    entry.name,
    [
      entry.data,
      { attrs: attributesOf(entry), level: 9, mtime: new Date(epochYear, 0, 1), os: unixHost },
    ],
  ])));

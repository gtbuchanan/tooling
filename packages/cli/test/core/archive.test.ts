import { spawnSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as build from '@gtbuchanan/test-utils/builders';
import { unzipSync } from 'fflate';
import { describe, it } from 'vitest';
import { type ArchiveEntry, tarGz, zip } from '#src/core/archive.js';
import { createTempDir } from '#test/helpers.js';

const encoder = new TextEncoder();

const decoder = new TextDecoder();

const entryOf = (overrides: Partial<ArchiveEntry> = {}): ArchiveEntry => ({
  data: encoder.encode(build.packageName()),
  isExecutable: false,
  name: `${build.packageName()}/${build.packageName()}`,
  ...overrides,
});

// The ustar block every header and its data are padded to
const block = 512;

// A string field of a ustar header, up to its first NUL
const field = (header: Uint8Array, offset: number, length: number): string =>
  decoder.decode(header.subarray(offset, offset + length)).replace(/\0.*$/sv, '');

const octal = (header: Uint8Array, offset: number, length: number): number =>
  Number.parseInt(field(header, offset, length).trim(), 8);

interface TarMember {
  readonly data: string;
  readonly mode: number;
  readonly mtime: number;
  readonly name: string;
}

// Reads a tar's members by the ustar layout: name, mode, size, mtime
const tarMembers = (tar: Uint8Array): readonly TarMember[] => {
  const members: TarMember[] = [];
  let offset = 0;
  while (offset + block <= tar.length && tar[offset] !== 0) {
    const header = tar.subarray(offset, offset + block);
    const size = octal(header, 124, 12);
    members.push({
      data: decoder.decode(tar.subarray(offset + block, offset + block + size)),
      mode: octal(header, 100, 8),
      mtime: octal(header, 136, 12),
      name: field(header, 0, 100),
    });
    offset += block + Math.ceil(size / block) * block;
  }

  return members;
};

const membersOf = (entries: readonly ArchiveEntry[]): readonly TarMember[] =>
  tarMembers(gunzipSync(tarGz(entries)));

interface CentralEntry {
  readonly date: number;
  readonly mode: number;
  readonly time: number;
}

// The zip's central directory, by file name: its DOS date and time, and the Unix mode
const centralDirectory = (archive: Uint8Array): ReadonlyMap<string, CentralEntry> => {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const entries = new Map<string, CentralEntry>();
  for (let offset = 0; offset + 46 <= archive.length; offset += 1) {
    if (view.getUint32(offset, true) !== 0x02_01_4B_50) {
      continue;
    }

    const nameLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(archive.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      date: view.getUint16(offset + 14, true),
      mode: view.getUint32(offset + 38, true) >>> 16,
      time: view.getUint16(offset + 12, true),
    });
  }

  return entries;
};

const zipModes = (archive: Uint8Array): ReadonlyMap<string, number> =>
  new Map([...centralDirectory(archive)].map(([name, { mode }]) => [name, mode]));

const zipDates = (archive: Uint8Array): ReadonlyMap<string, { date: number; time: number }> =>
  new Map([...centralDirectory(archive)].map(([name, { date, time }]) => [name, { date, time }]));

describe.concurrent(tarGz, () => {
  it('stores each entry under its name', ({ expect }) => {
    const entries = [entryOf(), entryOf()];
    const members = membersOf(entries);

    expect(members.map(({ data, name }) => ({ data, name }))).toStrictEqual(
      entries.map(({ data, name }) => ({ data: decoder.decode(data), name })),
    );
  });

  it('marks an executable entry as executable by everyone', ({ expect }) => {
    const members = membersOf([entryOf({ isExecutable: true })]);

    expect(members.map(({ mode }) => mode)).toStrictEqual([0o755]);
  });

  it('marks any other entry as readable by everyone', ({ expect }) => {
    const members = membersOf([entryOf()]);

    expect(members.map(({ mode }) => mode)).toStrictEqual([0o644]);
  });

  /*
   * An archive built twice from the same files is the same bytes, whenever
   * it ran, so no date reaches it from the clock.
   */
  it('dates every entry to the start of 1980', ({ expect }) => {
    const members = membersOf([entryOf()]);

    expect(members.map(({ mtime }) => mtime)).toStrictEqual([315_532_800]);
  });

  // gzip's header holds a modification time of its own, which zero leaves unset
  it('leaves the gzip header undated', ({ expect }) => {
    const header = tarGz([entryOf()]).subarray(4, 8);

    expect([...header]).toStrictEqual([0, 0, 0, 0]);
  });

  it('refuses a name too long for a tar header', ({ expect }) => {
    const name = 'f'.repeat(101);

    expect(() => tarGz([entryOf({ name })])).toThrow(`${name} is too long for a tar archive`);
  });

  it(
    'extracts with the system tar',
    { skip: process.platform === 'win32', tags: ['slow'] },
    ({ expect }) => {
      const dir = createTempDir();
      const entry = entryOf({ isExecutable: true });
      writeFileSync(path.join(dir, 'archive.tar.gz'), tarGz([entry]));

      // -p keeps the archive's modes, where a umask would otherwise narrow them
      const result = spawnSync('tar', ['-xpzf', 'archive.tar.gz'], { cwd: dir, encoding: 'utf8' });
      const file = path.join(dir, entry.name);

      expect({
        data: result.status === 0 ? readFileSync(file, 'utf8') : result.stderr,
        mode: result.status === 0 ? statSync(file).mode & 0o777 : undefined,
      }).toStrictEqual({ data: decoder.decode(entry.data), mode: 0o755 });
    },
  );
});

describe.concurrent(zip, () => {
  it('stores each entry under its name', ({ expect }) => {
    const entries = [entryOf(), entryOf()];
    const files = unzipSync(zip(entries));

    expect(Object.entries(files).map(([name, data]) => ({ data: decoder.decode(data), name })))
      .toStrictEqual(entries.map(({ data, name }) => ({ data: decoder.decode(data), name })));
  });

  // Windows ignores the mode, but a zip extracted elsewhere keeps the binary runnable
  it('marks an executable entry as executable by everyone', ({ expect }) => {
    const entry = entryOf({ isExecutable: true });

    expect(zipModes(zip([entry])).get(entry.name)).toBe(0o10_0755);
  });

  it('marks any other entry as readable by everyone', ({ expect }) => {
    const entry = entryOf();

    expect(zipModes(zip([entry])).get(entry.name)).toBe(0o10_0644);
  });

  // A DOS date can't reach before 1980, so zip's earliest stands in for none
  it('dates every entry to the start of 1980', ({ expect }) => {
    const entry = entryOf();

    expect(zipDates(zip([entry])).get(entry.name)).toStrictEqual({ date: 0x21, time: 0 });
  });
});

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { gunzipSync, unzipSync } from 'fflate';
import { describe, it, vi } from 'vitest';
import {
  type BinaryPackDeps,
  hostTargetOf,
  planBinaryPack,
  runBinaryPack,
} from '#src/toolchains/rust/commands/pack-binaries.js';
import type {
  BinaryArchive,
  CargoMetadata,
  Crate,
  IncludedFile,
} from '#src/toolchains/rust/metadata.js';
import { createTempDir } from '#test/helpers.js';

const linux = 'x86_64-unknown-linux-gnu';

const windows = 'x86_64-pc-windows-msvc';

const archived = (
  bins: readonly string[],
  include: readonly IncludedFile[] = [],
): BinaryArchive => ({ bins, include, kind: 'archived' });

const crateOf = (overrides: Partial<Crate> = {}): Crate => {
  const name = build.packageName();

  return {
    archive: archived([name]),
    binaries: [name],
    isCratesIoPublishable: true,
    name,
    version: build.semverVersion(),
    ...overrides,
  };
};

const resolved = (crates: readonly Crate[], targetDirectory = '/fake/target'): CargoMetadata =>
  ({ crates, kind: 'resolved', targetDirectory });

describe.concurrent(hostTargetOf, () => {
  it('reads the host target from rustc\'s verbose version', ({ expect }) => {
    const output = [
      'rustc 1.100.0 (abc 2026-01-01)',
      'binary: rustc',
      `host: ${linux}`,
      'release: 1.100.0',
    ].join('\n');

    expect(hostTargetOf(output)).toBe(linux);
  });

  it('reads no target from output without a host line', ({ expect }) => {
    expect(hostTargetOf('rustc 1.100.0\n')).toBeUndefined();
  });
});

describe.concurrent(planBinaryPack, () => {
  it('builds every archived binary for release in one cargo run', ({ expect }) => {
    const [first, second] = [crateOf(), crateOf()];
    const plan = planBinaryPack(resolved([first, second]), linux);

    expect(plan).toHaveProperty('args', [
      'build',
      '--release',
      '--locked',
      '--message-format=json-render-diagnostics',
      `--package=${first.name}`,
      `--package=${second.name}`,
      `--bin=${first.name}`,
      `--bin=${second.name}`,
    ]);
  });

  // cargo then refuses a binary whose required features are off, naming them
  it('builds only the binaries a crate archives', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool']), binaries: ['other', 'tool'] });
    const plan = planBinaryPack(resolved([crate]), linux);

    expect(plan).not.toHaveProperty('args', expect.arrayContaining(['--bin=other']));
  });

  it('leaves a crate without binary archives out', ({ expect }) => {
    const plain = crateOf({ archive: { kind: 'none' } });
    const plan = planBinaryPack(resolved([crateOf(), plain]), linux);

    expect(plan).not.toHaveProperty('args', expect.arrayContaining([`--package=${plain.name}`]));
  });

  it('gzips a tar of a crate\'s binaries outside Windows', ({ expect }) => {
    const crate = crateOf();
    const base = `${crate.name}-${crate.version}-${linux}`;

    expect(planBinaryPack(resolved([crate], '/fake/target'), linux)).toHaveProperty('archives', [{
      destination: path.join('dist', 'packages', 'binaries', `${base}.tar.gz`),
      entries: [{
        isExecutable: true,
        name: crate.name,
        source: path.join('/fake/target', 'release', crate.name),
      }],
      format: 'tar.gz',
    }]);
  });

  it('zips a crate\'s binaries on Windows, under their .exe names', ({ expect }) => {
    const crate = crateOf();
    const base = `${crate.name}-${crate.version}-${windows}`;

    expect(planBinaryPack(resolved([crate], '/fake/target'), windows)).toHaveProperty('archives', [{
      destination: path.join('dist', 'packages', 'binaries', `${base}.zip`),
      entries: [{
        isExecutable: true,
        name: `${crate.name}.exe`,
        source: path.join('/fake/target', 'release', `${crate.name}.exe`),
      }],
      format: 'zip',
    }]);
  });

  it('packs each included file beside the binaries', ({ expect }) => {
    const source = `/fake/crate/${build.packageName()}.json`;
    const crate = crateOf({ archive: archived(['bin'], [{ name: 'docs/a.json', source }]) });
    const plan = planBinaryPack(resolved([crate]), linux);

    expect(plan).toHaveProperty(
      ['archives', 0, 'entries', 1],
      { isExecutable: false, name: 'docs/a.json', source },
    );
  });

  it('packs nothing where no crate ships binary archives', ({ expect }) => {
    const plan = planBinaryPack(resolved([crateOf({ archive: { kind: 'none' } })]), linux);

    expect(plan).toStrictEqual({ kind: 'none' });
  });

  it('fails with every crate\'s reason where binary archives are invalid', ({ expect }) => {
    const [first, second] = [build.packageName(), build.packageName()];
    const metadata = resolved([
      crateOf({ archive: { kind: 'invalid', message: first } }),
      crateOf(),
      crateOf({ archive: { kind: 'invalid', message: second } }),
    ]);

    expect(planBinaryPack(metadata, linux))
      .toStrictEqual({ kind: 'failed', message: `${first}; ${second}` });
  });

  it('fails with cargo\'s reason where cargo metadata failed', ({ expect }) => {
    const message = build.packageName();

    expect(planBinaryPack({ kind: 'failed', message }, linux))
      .toStrictEqual({ kind: 'failed', message });
  });

  it('fails where the root holds no Cargo workspace', ({ expect }) => {
    expect(planBinaryPack({ kind: 'absent' }, linux))
      .toStrictEqual({ kind: 'failed', message: 'the root holds no Cargo workspace' });
  });
});

const decoder = new TextDecoder();

// The line cargo's JSON messages report a built binary with
const artifactLine = (executable: string): string =>
  JSON.stringify({ executable, reason: 'compiler-artifact', target: { kind: ['bin'] } });

/*
 * Writes each binary, holding its name, and reports it as cargo does.
 * Synchronous, since the suite's mock reset after a concurrent test can
 * land while a fake cargo awaits.
 */
const writeBinaries = (dir: string, bins: readonly string[]): string => {
  mkdirSync(dir, { recursive: true });
  for (const bin of bins) {
    writeFileSync(path.join(dir, bin), bin);
  }

  return bins.map(bin => artifactLine(path.join(dir, bin))).join('\n');
};

// A fake cargo run, printing what `run` returns
const cargoPrinting = async (run: () => string): Promise<string> => {
  await Promise.resolve();

  return run();
};

/*
 * A workspace in a temporary directory whose fake cargo writes each of
 * `crates`' binaries where the real one would, holding its name.
 */
const workspaceDeps = (crates: readonly Crate[], extra: readonly string[] = []) => {
  const dir = createTempDir();
  const targetDirectory = path.join(dir, 'target');
  const bins = crates.flatMap(({ archive }) => (archive.kind === 'archived' ? archive.bins : []));
  const runCargo = vi.fn<BinaryPackDeps['runCargo']>(
    async () => cargoPrinting(() => writeBinaries(path.join(targetDirectory, 'release'), bins)),
  );
  const deps: BinaryPackDeps = {
    dir,
    extra,
    hostTarget: linux,
    metadata: resolved(crates, targetDirectory),
    runCargo,
  };

  return { deps, dir, runCargo };
};

const destinationOf = (dir: string, { name, version }: Crate): string =>
  path.join(dir, 'dist', 'packages', 'binaries', `${name}-${version}-${linux}.tar.gz`);

// The names and contents in a gzipped tar, read by ustar's name and size fields
const tarContents = (file: string): Readonly<Record<string, string>> => {
  const tar = gunzipSync(readFileSync(file));
  const contents: Record<string, string> = {};
  for (let offset = 0; tar[offset] !== 0;) {
    const name = decoder.decode(tar.subarray(offset, offset + 100)).replace(/\0.*$/sv, '');
    const size = Number.parseInt(decoder.decode(tar.subarray(offset + 124, offset + 135)), 8);
    contents[name] = decoder.decode(tar.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }

  return contents;
};

describe.concurrent(runBinaryPack, () => {
  it('runs cargo with the extra arguments after its own', async ({ expect }) => {
    const crate = crateOf();
    const extra = [`--jobs=${build.semverVersion()}`];
    const { deps, runCargo } = workspaceDeps([crate], extra);

    await runBinaryPack(deps);

    expect(runCargo).toHaveBeenCalledWith([
      'build',
      '--release',
      '--locked',
      '--message-format=json-render-diagnostics',
      `--package=${crate.name}`,
      `--bin=${crate.name}`,
      ...extra,
    ]);
  });

  it('archives each crate\'s binaries and included files', async ({ expect }) => {
    const dir = createTempDir();
    const included = path.join(dir, 'notes.txt');
    const notes = build.packageName();
    writeFileSync(included, notes);
    const include = [{ name: 'notes.txt', source: included }];
    const crate = crateOf({ archive: archived(['tool'], include) });
    const { deps, dir: root } = workspaceDeps([crate]);

    await runBinaryPack(deps);

    expect(tarContents(destinationOf(root, crate)))
      .toStrictEqual({ 'notes.txt': notes, 'tool': 'tool' });
  });

  it('zips the binaries for a Windows target', async ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool']) });
    const { deps, dir } = workspaceDeps([crate]);
    const releaseDir = path.join(dir, 'target', 'release');
    const runCargo = async () => cargoPrinting(() => writeBinaries(releaseDir, ['tool.exe']));
    const base = `${crate.name}-${crate.version}-${windows}`;

    await runBinaryPack({ ...deps, hostTarget: windows, runCargo });

    const file = path.join(dir, 'dist', 'packages', 'binaries', `${base}.zip`);
    const files = unzipSync(readFileSync(file));

    expect(Object.keys(files)).toStrictEqual(['tool.exe']);
  });

  // A version bump leaves the last version's archives behind otherwise
  it('removes the archives an earlier run left', async ({ expect }) => {
    const { deps, dir } = workspaceDeps([crateOf()]);
    const stale = destinationOf(dir, crateOf());
    mkdirSync(path.dirname(stale), { recursive: true });
    writeFileSync(stale, '');

    await runBinaryPack(deps);

    expect(existsSync(stale)).toBe(false);
  });

  // A configured build.target puts the build there, beside a stale host binary
  it('fails where cargo built a binary for another target', async ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool']) });
    const { deps, dir } = workspaceDeps([crate]);
    const crossDir = path.join(dir, 'target', 'aarch64-unknown-linux-musl', 'release');
    const runCargo = async () => cargoPrinting(() => {
      writeBinaries(path.join(dir, 'target', 'release'), ['tool']);

      return writeBinaries(crossDir, ['tool']);
    });

    await expect(runBinaryPack({ ...deps, runCargo }))
      .rejects.toThrow(`cargo built tool into ${crossDir}`);
  });

  it('fails where cargo reported no binary it was to archive', async ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool']) });
    const { deps } = workspaceDeps([crate]);

    await expect(runBinaryPack({ ...deps, runCargo: async () => cargoPrinting(() => '') }))
      .rejects.toThrow('cargo built no tool');
  });

  it('fails where binary archives are invalid', async ({ expect }) => {
    const message = build.packageName();
    const { deps } = workspaceDeps([]);
    const metadata = resolved([crateOf({ archive: { kind: 'invalid', message } })]);

    await expect(runBinaryPack({ ...deps, metadata })).rejects.toThrow(message);
  });

  it('runs no cargo where no crate ships binary archives', async ({ expect }) => {
    const { deps, runCargo } = workspaceDeps([crateOf({ archive: { kind: 'none' } })]);

    await runBinaryPack(deps);

    expect(runCargo).not.toHaveBeenCalled();
  });
});

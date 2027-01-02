import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { unzipSync } from 'fflate';
import { describe, it } from 'vitest';
import { planBinaryPack, runBinaryPack } from '#src/toolchains/rust/commands/pack-binaries.js';
import { createTempDir } from '#test/helpers.js';
import {
  archived,
  cargoPrinting,
  crateOf,
  destinationOf,
  linux,
  macos,
  resolved,
  tarContents,
  windows,
  workspaceDeps,
  writeBinaries,
} from '#test/toolchains/rust/commands/binary-pack-fixtures.js';

const android = 'aarch64-linux-android';

const flags = ['--release', '--locked', '--message-format=json-render-diagnostics'];

describe.concurrent(planBinaryPack, () => {
  it('builds a target zig links with cargo-zigbuild', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [macos]) });

    expect(planBinaryPack(resolved([crate]), macos, linux)).toHaveProperty('builds', [[
      'zigbuild',
      ...flags,
      `--target=${macos}`,
      `--package=${crate.name}`,
      '--bin=tool',
    ]]);
  });

  // A shared cache keys the archive on its target alone, whatever machine built it
  it('builds the host\'s own target with cargo-zigbuild too', ({ expect }) => {
    const crate = crateOf();

    expect(planBinaryPack(resolved([crate]), linux, linux))
      .toHaveProperty(['builds', 0, 0], 'zigbuild');
  });

  it.for([windows, android])('builds %s, which zig can\'t link, with cargo on its host', (
    target,
    { expect },
  ) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [target]) });

    expect(planBinaryPack(resolved([crate]), target, target)).toHaveProperty('builds', [[
      'build',
      ...flags,
      `--target=${target}`,
      `--package=${crate.name}`,
      '--bin=tool',
    ]]);
  });

  it('fails a target zig can\'t link on any other host', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [windows]) });

    expect(planBinaryPack(resolved([crate]), windows, linux)).toStrictEqual({
      kind: 'failed',
      message: `${windows} builds only on a ${windows} host, since zig can't link it`,
    });
  });

  it('archives only the crates that declare the target', ({ expect }) => {
    const [apple, other] = [
      crateOf({ archive: archived(['tool'], [], [], [macos]) }),
      crateOf(),
    ];
    const plan = planBinaryPack(resolved([apple, other]), macos, linux);

    expect(plan).toHaveProperty(
      ['builds', 0],
      expect.not.arrayContaining([`--package=${other.name}`]),
    );
  });

  it('packs nothing where no crate declares the target', ({ expect }) => {
    const metadata = resolved([crateOf()]);

    expect(planBinaryPack(metadata, macos, linux)).toStrictEqual({ kind: 'none' });
  });

  it('builds only the binaries a crate archives', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool']), binaries: ['other', 'tool'] });

    expect(planBinaryPack(resolved([crate]), linux, linux))
      .toHaveProperty(['builds', 0], expect.not.arrayContaining(['--bin=other']));
  });

  it('gzips a tar of a crate\'s binaries outside Windows', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [macos]) });
    const base = `${crate.name}-${crate.version}-${macos}`;

    expect(planBinaryPack(resolved([crate], '/fake/target'), macos, linux))
      .toHaveProperty('archives', [{
        destination: path.join('dist', 'packages', 'binaries', `${base}.tar.gz`),
        entries: [{
          isExecutable: true,
          name: 'tool',
          source: path.join('/fake/target', macos, 'release', 'tool'),
        }],
        format: 'tar.gz',
        generate: [],
        scratch: path.join('/fake/target', 'gtb-generated', macos, crate.name),
      }]);
  });

  it('zips a crate\'s binaries for Windows, under their .exe names', ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [windows]) });
    const base = `${crate.name}-${crate.version}-${windows}`;
    const plan = planBinaryPack(resolved([crate], '/fake/target'), windows, windows);

    expect(plan).toHaveProperty(
      ['archives', 0, 'destination'],
      path.join('dist', 'packages', 'binaries', `${base}.zip`),
    );
    expect(plan).toHaveProperty(['archives', 0, 'entries'], [{
      isExecutable: true,
      name: 'tool.exe',
      source: path.join('/fake/target', windows, 'release', 'tool.exe'),
    }]);
  });

  it('packs each included file beside the binaries', ({ expect }) => {
    const source = `/fake/crate/${build.packageName()}.json`;
    const crate = crateOf({ archive: archived(['bin'], [{ name: 'docs/a.json', source }]) });

    expect(planBinaryPack(resolved([crate]), linux, linux)).toHaveProperty(
      ['archives', 0, 'entries', 1],
      { isExecutable: false, name: 'docs/a.json', source },
    );
  });

  // A target's binaries may not run where they were built, and its tasks run side by side
  it('builds the binaries generators run for the host first', ({ expect }) => {
    const generate = [{ args: [], artifacts: ['a.json'], bin: 'helper' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate, [macos]) });

    expect(planBinaryPack(resolved([crate]), macos, linux)).toHaveProperty(['builds', 0], [
      'build',
      ...flags,
      `--package=${crate.name}`,
      '--bin=helper',
    ]);
  });

  it('cross-builds no binary only a generator runs', ({ expect }) => {
    const generate = [{ args: [], artifacts: ['a.json'], bin: 'helper' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate, [macos]) });

    expect(planBinaryPack(resolved([crate]), macos, linux))
      .toHaveProperty(['builds', 1], expect.not.arrayContaining(['--bin=helper']));
  });

  it.for([
    { executable: 'tool', host: linux },
    { executable: 'tool.exe', host: windows },
  ])('generates files with the binary the host build made on $host', (
    { executable, host },
    { expect },
  ) => {
    const generate = [{ args: ['manifest'], artifacts: ['tool.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate, [macos]) });

    expect(planBinaryPack(resolved([crate], '/fake/target'), macos, host))
      .toHaveProperty(['archives', 0, 'generate'], [{
        args: ['manifest'],
        artifacts: ['tool.json'],
        executable: path.join('/fake/target', 'release', executable),
      }]);
  });

  it('packs each generated file from the target\'s scratch directory', ({ expect }) => {
    const generate = [{ args: [], artifacts: ['tool.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate, [macos]) });

    expect(planBinaryPack(resolved([crate], '/fake/target'), macos, linux))
      .toHaveProperty(['archives', 0, 'entries', 1], {
        isExecutable: false,
        name: 'tool.json',
        source: path.join('/fake/target', 'gtb-generated', macos, crate.name, 'tool.json'),
      });
  });

  it('fails with every crate\'s reason where binary archives are invalid', ({ expect }) => {
    const [first, second] = [build.packageName(), build.packageName()];
    const metadata = resolved([
      crateOf({ archive: { kind: 'invalid', message: first } }),
      crateOf(),
      crateOf({ archive: { kind: 'invalid', message: second } }),
    ]);

    expect(planBinaryPack(metadata, linux, linux))
      .toStrictEqual({ kind: 'failed', message: `${first}; ${second}` });
  });

  it('fails with cargo\'s reason where cargo metadata failed', ({ expect }) => {
    const message = build.packageName();

    expect(planBinaryPack({ kind: 'failed', message }, linux, linux))
      .toStrictEqual({ kind: 'failed', message });
  });

  it('fails where the root holds no Cargo workspace', ({ expect }) => {
    expect(planBinaryPack({ kind: 'absent' }, linux, linux))
      .toStrictEqual({ kind: 'failed', message: 'the root holds no Cargo workspace' });
  });
});

describe.concurrent(runBinaryPack, () => {
  it('runs cargo with the extra arguments after its own', async ({ expect }) => {
    const crate = crateOf();
    const extra = [`--jobs=${build.semverVersion()}`];
    const { deps, runCargo } = workspaceDeps([crate], extra);

    await runBinaryPack(deps);

    expect(runCargo).toHaveBeenCalledWith(expect.arrayContaining(['zigbuild', ...extra]));
  });

  it('archives each crate\'s binaries and included files', async ({ expect }) => {
    const included = path.join(createTempDir(), 'notes.txt');
    const notes = build.packageName();
    writeFileSync(included, notes);
    const include = [{ name: 'notes.txt', source: included }];
    const crate = crateOf({ archive: archived(['tool'], include) });
    const { deps, dir } = workspaceDeps([crate]);

    await runBinaryPack(deps);

    expect(tarContents(destinationOf(dir, crate)))
      .toStrictEqual({ 'notes.txt': notes, 'tool': 'tool' });
  });

  it('zips the binaries for a Windows target', async ({ expect }) => {
    const crate = crateOf({ archive: archived(['tool'], [], [], [windows]) });
    const { deps, dir } = workspaceDeps([crate], [], windows);
    const base = `${crate.name}-${crate.version}-${windows}`;

    await runBinaryPack({ ...deps, hostTarget: windows });

    const file = path.join(dir, 'dist', 'packages', 'binaries', `${base}.zip`);

    const files = unzipSync(readFileSync(file));

    expect(Object.keys(files)).toStrictEqual(['tool.exe']);
  });

  // A version bump leaves the last version's archives behind otherwise
  it('removes the archives an earlier run left for the target', async ({ expect }) => {
    const crate = crateOf();
    const { deps, dir } = workspaceDeps([crate]);
    const stale = destinationOf(dir, { ...crate, version: '0.0.0-stale' });
    mkdirSync(path.dirname(stale), { recursive: true });
    writeFileSync(stale, '');

    await runBinaryPack(deps);

    expect(existsSync(stale)).toBe(false);
  });

  // Each target's task writes into the same directory
  it('keeps the archives another target\'s run left', async ({ expect }) => {
    const crate = crateOf();
    const { deps, dir } = workspaceDeps([crate]);
    const other = destinationOf(dir, crate, macos);
    mkdirSync(path.dirname(other), { recursive: true });
    writeFileSync(other, '');

    await runBinaryPack(deps);

    expect(existsSync(other)).toBe(true);
  });

  // A configured build.target puts the generators' host build there, beside a stale binary
  it('fails where cargo built a generator\'s binary for another target', async ({ expect }) => {
    const generate = [{ args: [], artifacts: ['a.json'], bin: 'helper' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir } = workspaceDeps([crate]);
    const elsewhere = path.join(dir, 'target', 'aarch64-unknown-linux-musl', 'release');
    const runCargo = async (args: readonly string[]) => cargoPrinting(() =>
      (args[0] === 'zigbuild'
        ? writeBinaries(path.join(dir, 'target', linux, 'release'), ['tool'])
        : writeBinaries(elsewhere, ['helper'])));

    await expect(runBinaryPack({ ...deps, runCargo }))
      .rejects.toThrow(`cargo built helper into ${elsewhere}`);
  });

  it('fails where cargo reported no binary it was to archive', async ({ expect }) => {
    const { deps } = workspaceDeps([crateOf({ archive: archived(['tool']) })]);

    await expect(runBinaryPack({ ...deps, runCargo: async () => cargoPrinting(() => '') }))
      .rejects.toThrow('cargo built no tool');
  });

  it('fails where binary archives are invalid', async ({ expect }) => {
    const message = build.packageName();
    const { deps } = workspaceDeps([]);
    const metadata = resolved([crateOf({ archive: { kind: 'invalid', message } })]);

    await expect(runBinaryPack({ ...deps, metadata })).rejects.toThrow(message);
  });

  it('runs no cargo where no crate declares the target', async ({ expect }) => {
    const { deps, runCargo } = workspaceDeps([crateOf()], [], macos);

    await runBinaryPack(deps);

    expect(runCargo).not.toHaveBeenCalled();
  });
});

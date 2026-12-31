import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import {
  type BinaryPackDeps,
  runBinaryPack,
} from '#src/toolchains/rust/commands/pack-binaries.js';
import {
  archived,
  binaryPrinting,
  cargoPrinting,
  crateOf,
  destinationOf,
  linux,
  tarContents,
  workspaceDeps,
  writeBinaries,
} from '#test/toolchains/rust/commands/binary-pack-fixtures.js';

// A fake generator writing each of `files` into the directory it runs in
const writing = (files: Readonly<Record<string, string>>): BinaryPackDeps['runBinary'] =>
  async (_executable, _args, cwd) => {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(path.join(cwd, name), content);
    }

    return binaryPrinting('ignored');
  };

describe.concurrent('runBinaryPack with generated files', () => {
  // Its trailing newline is part of the file
  it('packs a generated file holding what its command printed', async ({ expect }) => {
    const printed = `${build.packageName()}\n`;
    const generate = [{ args: [], artifacts: ['tool.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir } = workspaceDeps([crate]);

    await runBinaryPack({ ...deps, runBinary: async () => binaryPrinting(printed) });

    expect(tarContents(destinationOf(dir, crate)))
      .toStrictEqual({ 'tool': 'tool', 'tool.json': printed });
  });

  it('runs a generator\'s binary with its arguments in the scratch directory', async (
    { expect },
  ) => {
    const generate = [{ args: ['manifest', '--all'], artifacts: ['tool.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir, runBinary } = workspaceDeps([crate]);

    await runBinaryPack(deps);

    expect(runBinary).toHaveBeenCalledWith(
      path.join(dir, 'target', 'release', 'tool'),
      ['manifest', '--all'],
      path.join(dir, 'target', 'gtb-generated', linux, crate.name),
    );
  });

  it('packs the files a generator of several writes itself', async ({ expect }) => {
    const generate = [{ args: [], artifacts: ['a.json', 'b.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir } = workspaceDeps([crate]);
    await runBinaryPack({ ...deps, runBinary: writing({ 'a.json': 'a', 'b.json': 'b' }) });

    expect(tarContents(destinationOf(dir, crate)))
      .toStrictEqual({ 'a.json': 'a', 'b.json': 'b', 'tool': 'tool' });
  });

  it('fails where cargo reported no program a generator runs', async ({ expect }) => {
    const crate = crateOf({
      archive: archived(['tool'], [], [{ args: [], artifacts: ['a.json'], bin: 'helper' }]),
    });
    const { deps, dir } = workspaceDeps([crate]);
    const targetRelease = path.join(dir, 'target', linux, 'release');
    const runCargo = async (args: readonly string[]) => cargoPrinting(() =>
      (args[0] === 'zigbuild' ? writeBinaries(targetRelease, ['tool']) : ''));

    await expect(runBinaryPack({ ...deps, runCargo })).rejects.toThrow('cargo built no helper');
  });

  // Its stdout is then incidental, as with a command taking an output path
  it('packs the file a generator of one writes itself', async ({ expect }) => {
    const generate = [{ args: ['--out', 'a.json'], artifacts: ['a.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir } = workspaceDeps([crate]);
    await runBinaryPack({ ...deps, runBinary: writing({ 'a.json': 'own' }) });

    expect(tarContents(destinationOf(dir, crate)))
      .toStrictEqual({ 'a.json': 'own', 'tool': 'tool' });
  });

  it('fails with what a generator reported where it exits nonzero', async ({ expect }) => {
    const reason = build.packageName();
    const generate = [{ args: ['manifest'], artifacts: ['tool.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps } = workspaceDeps([crate]);

    await expect(runBinaryPack({ ...deps, runBinary: async () => binaryPrinting('', 3, reason) }))
      .rejects.toThrow(`tool manifest exited with code 3: ${reason}`);
  });

  // A file an earlier run left in the scratch directory doesn't count
  it('fails where a generator of several wrote no file it names', async ({ expect }) => {
    const generate = [{ args: [], artifacts: ['a.json', 'b.json'], bin: 'tool' }];
    const crate = crateOf({ archive: archived(['tool'], [], generate) });
    const { deps, dir } = workspaceDeps([crate]);
    const scratch = path.join(dir, 'target', 'gtb-generated', linux, crate.name);
    mkdirSync(scratch, { recursive: true });
    writeFileSync(path.join(scratch, 'b.json'), 'stale');

    await expect(runBinaryPack({ ...deps, runBinary: writing({ 'a.json': 'a' }) }))
      .rejects.toThrow('tool wrote no b.json');
  });
});

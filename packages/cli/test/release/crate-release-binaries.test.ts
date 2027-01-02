import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { executePublishCrates } from '#src/release/crate-release.js';
import { createCargoRoot, stubCrateDeps } from '#test/release/crate-fixtures.js';

const linux = 'x86_64-unknown-linux-gnu';

const windows = 'x86_64-pc-windows-msvc';

// Leaves `files` in dist/packages/binaries, as pack and CD's download do, each holding `abc`
const writeArchives = (root: string, files: readonly string[]): void => {
  const dir = path.join(root, 'dist', 'packages', 'binaries');
  mkdirSync(dir, { recursive: true });
  for (const file of files) {
    writeFileSync(path.join(dir, file), 'abc');
  }
};

// The assets of the release published for `tag`, by file name
const assetsOf = (
  stub: ReturnType<typeof stubCrateDeps>,
  tag: string,
): readonly string[] =>
  stub.published().find(release => release.tag === tag)?.assets
    .map(asset => path.basename(asset)) ?? [];

const sumsOf = (stub: ReturnType<typeof stubCrateDeps>, tag: string): string => {
  const sums = stub.published().find(release => release.tag === tag)?.assets
    .find(asset => path.basename(asset) === 'SHA256SUMS');

  return sums === undefined ? '' : readFileSync(sums, 'utf8');
};

// The SHA-256 of `abc`, which every fake archive holds
const abcDigest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe.concurrent('executePublishCrates with binary archives', () => {
  it('attaches a crate\'s archives and their sums to its release', async ({ expect }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    const archives = [`${name}-0.1.0-${windows}.zip`, `${name}-0.1.0-${linux}.tar.gz`];
    writeArchives(root, archives);
    const stub = stubCrateDeps(root, {
      indexed: { [name]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name }],
    });

    await executePublishCrates(stub.deps);

    expect(assetsOf(stub, `${name}@0.1.0`)).toStrictEqual([...archives, 'SHA256SUMS']);
  });

  it('lists each archive\'s SHA-256 in the sums', async ({ expect }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    const archives = [`${name}-0.1.0-${windows}.zip`, `${name}-0.1.0-${linux}.tar.gz`];
    writeArchives(root, archives);
    const stub = stubCrateDeps(root, {
      indexed: { [name]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name }],
    });

    await executePublishCrates(stub.deps);

    expect(sumsOf(stub, `${name}@0.1.0`))
      .toBe(archives.map(archive => `${abcDigest}  ${archive}\n`).join(''));
  });

  // A crate whose name extends this one's, and this one's last version, share the directory
  it('leaves off the archives of other crates and versions', async ({ expect }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    const own = `${name}-0.1.0-${linux}.tar.gz`;
    const others = [`${name}-0.0.9-${linux}.tar.gz`, `${name}-cli-0.1.0-${linux}.tar.gz`];
    writeArchives(root, [own, ...others]);
    const stub = stubCrateDeps(root, {
      indexed: { [name]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name }],
    });

    await executePublishCrates(stub.deps);

    expect(assetsOf(stub, `${name}@0.1.0`)).toStrictEqual([own, 'SHA256SUMS']);
  });

  it('attaches nothing to a crate that ships no binary archives', async ({ expect }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    writeArchives(root, [`${name}-0.1.0-${linux}.tar.gz`]);
    const stub = stubCrateDeps(root, { indexed: { [name]: ['0.1.0'] }, members: [{ name }] });

    await executePublishCrates(stub.deps);

    expect(assetsOf(stub, `${name}@0.1.0`)).toStrictEqual([]);
  });

  // A release is immutable once published, so one missing its binaries can't be fixed after
  it('fails the release of a crate whose archives are missing', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name }],
    });

    await expect(executePublishCrates(stub.deps))
      .rejects.toThrow(`no binary archives for ${name}@0.1.0 in dist/packages/binaries`);
  });

  // crates.io takes no version back, so the crate would ship there without its release
  it('publishes no crate to crates.io whose archives are missing', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ binaries: { targets: [linux] }, name }],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(Error);

    expect(stub.cargoCalls().filter(({ args }) => args[0] === 'publish')).toStrictEqual([]);
  });

  // A manual run without pack, backfilling another crate, would otherwise fail on this one
  it('needs no archives for a crate whose release exists', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name }],
      released: [`${name}@0.1.0`],
    });

    await expect(executePublishCrates(stub.deps)).resolves.toBeUndefined();
  });

  it('still releases the other crates where one\'s archives are missing', async ({ expect }) => {
    const [missing, plain] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [missing]: ['0.1.0'], [plain]: ['0.1.0'] },
      members: [{ binaries: { targets: [linux] }, name: missing }, { name: plain }],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(Error);

    expect(stub.published().map(({ tag }) => tag)).toStrictEqual([`${plain}@0.1.0`]);
  });
});

// Binary archives are a release of their own, apart from where cargo publishes
describe.concurrent('executePublishCrates for a crate kept off crates.io', () => {
  it('releases a crate declaring publish = false that ships binary archives', async ({
    expect,
  }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    const archive = `${name}-0.1.0-${linux}.tar.gz`;
    writeArchives(root, [archive]);
    const stub = stubCrateDeps(root, {
      members: [{ binaries: { targets: [linux] }, name, publish: [] }],
    });

    await executePublishCrates(stub.deps);

    expect(assetsOf(stub, `${name}@0.1.0`)).toStrictEqual([archive, 'SHA256SUMS']);
  });

  it('keeps a crate declaring publish = false off crates.io', async ({ expect }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    writeArchives(root, [`${name}-0.1.0-${linux}.tar.gz`]);
    const stub = stubCrateDeps(root, {
      members: [{ binaries: { targets: [linux] }, name, publish: [] }],
    });

    await executePublishCrates(stub.deps);

    expect(stub.cargoCalls().map(({ args }) => args[0])).toStrictEqual(['metadata']);
  });

  it('releases a crate restricted to another registry that ships binary archives', async ({
    expect,
  }) => {
    const root = createCargoRoot();
    const name = build.packageName();
    writeArchives(root, [`${name}-0.1.0-${linux}.tar.gz`]);
    const stub = stubCrateDeps(root, {
      members: [{ binaries: { targets: [linux] }, name, publish: ['internal'] }],
    });

    await executePublishCrates(stub.deps);

    expect(stub.published().map(({ tag }) => tag)).toStrictEqual([`${name}@0.1.0`]);
  });

  it('releases nothing for a crate declaring publish = false alone', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: build.packageName(), publish: [] }],
    });

    await executePublishCrates(stub.deps);

    expect(stub.published()).toStrictEqual([]);
  });
});

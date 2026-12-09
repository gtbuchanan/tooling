import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import {
  type CargoRun,
  cargoMetadata,
  interpretCargoMetadata,
} from '#src/toolchains/rust/metadata.js';
import { createTempDir } from '#test/helpers.js';

// The package id cargo gives a crate, as `workspace_members` lists it
const packageId = (name: string): string => `path+file:///fake/root/crates/${name}#${name}@0.1.0`;

// `cargo metadata` output naming `packages`, of which `members` are the workspace's
const metadataOutput = (packages: readonly string[], members: readonly string[]): string =>
  JSON.stringify({
    packages: packages.map(name => ({ id: packageId(name), name, version: '0.1.0' })),
    workspace_members: members.map(packageId),
  });

const exited = (stdout: string, code = 0, stderr = ''): CargoRun =>
  ({ code, kind: 'exited', stderr, stdout });

describe.concurrent(interpretCargoMetadata, () => {
  it('names a workspace member\'s crate', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput([name], [name]);

    expect(interpretCargoMetadata(exited(output)))
      .toStrictEqual({ crates: [name], kind: 'resolved' });
  });

  it('sorts the crates by name', ({ expect }) => {
    const output = metadataOutput(['zebra', 'aardvark'], ['zebra', 'aardvark']);

    expect(interpretCargoMetadata(exited(output)))
      .toStrictEqual({ crates: ['aardvark', 'zebra'], kind: 'resolved' });
  });

  it('leaves out a package that is not a workspace member', ({ expect }) => {
    const member = build.packageName();
    const output = metadataOutput([member, build.packageName()], [member]);

    expect(interpretCargoMetadata(exited(output)))
      .toStrictEqual({ crates: [member], kind: 'resolved' });
  });

  it('reports the error cargo printed when it exits non-zero', ({ expect }) => {
    const error = `error: ${build.packageName()}`;

    expect(interpretCargoMetadata(exited('', 101, error)))
      .toStrictEqual({ kind: 'failed', message: `cargo metadata failed: ${error}` });
  });

  it('reports a cargo that could not be started', ({ expect }) => {
    const message = `spawnSync cargo ENOENT ${build.packageName()}`;

    expect(interpretCargoMetadata({ kind: 'unspawned', message }))
      .toStrictEqual({ kind: 'failed', message: `cargo metadata could not run: ${message}` });
  });

  it('reports output that is not cargo metadata', ({ expect }) => {
    expect(interpretCargoMetadata(exited('{"packages":"none"}'))).toStrictEqual({
      kind: 'failed',
      message: 'cargo metadata printed output gtb cannot read',
    });
  });
});

// Writes a crate named `name` to `dir` under `rootDir`
const writeCrate = (rootDir: string, dir: string, name: string): void => {
  mkdirSync(path.join(rootDir, dir, 'src'), { recursive: true });
  writeFileSync(
    path.join(rootDir, dir, 'Cargo.toml'),
    `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n`,
  );
  writeFileSync(path.join(rootDir, dir, 'src', 'lib.rs'), '');
};

describe.concurrent('cargoMetadata probe', () => {
  // A root without a Cargo workspace never starts cargo, so a repository without it is unaffected
  it('collects nothing where the root holds no Cargo workspace', ({ expect }) => {
    const dir = createTempDir();

    expect(cargoMetadata.collect({ capabilities: new Set(), dir }))
      .toStrictEqual({ kind: 'absent' });
  });

  it('names the crates of a real Cargo workspace', { tags: ['slow'] }, ({ expect }) => {
    const dir = createTempDir();
    const name = build.packageName();
    writeFileSync(
      path.join(dir, 'Cargo.toml'),
      '[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/skipped"]\nresolver = "2"\n',
    );
    writeCrate(dir, 'crates/kept', name);
    writeCrate(dir, 'crates/skipped', `${name}-skipped`);

    expect(cargoMetadata.collect({ capabilities: new Set([cargoWorkspace]), dir }))
      .toStrictEqual({ crates: [name], kind: 'resolved' });
  });
});

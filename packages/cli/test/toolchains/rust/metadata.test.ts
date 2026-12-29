import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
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
import {
  defaultTargetDirectory,
  exited,
  metadataOutput,
} from '#test/toolchains/rust/metadata-output.js';

const crateNamesOf = (run: CargoRun): readonly string[] => {
  const result = interpretCargoMetadata(run);

  return result.kind === 'resolved' ? result.crates.map(({ name }) => name) : [];
};

describe.concurrent(interpretCargoMetadata, () => {
  it('reports a member crate\'s version', ({ expect }) => {
    const version = build.semverVersion();
    const output = metadataOutput({ members: [{ name: build.packageName(), version }] });
    const result = interpretCargoMetadata(exited(output));

    expect(result.kind === 'resolved' ? result.crates.map(crate => crate.version) : [])
      .toStrictEqual([version]);
  });

  it('names a workspace member\'s crate', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({ members: [{ name }] });

    expect(interpretCargoMetadata(exited(output))).toStrictEqual({
      crates: [{
        archive: { kind: 'none' },
        binaries: [],
        isCratesIoPublishable: true,
        name,
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: defaultTargetDirectory,
    });
  });

  it('sorts the crates by name', ({ expect }) => {
    const output = metadataOutput({ members: [{ name: 'zebra' }, { name: 'aardvark' }] });

    expect(crateNamesOf(exited(output))).toStrictEqual(['aardvark', 'zebra']);
  });

  it('leaves out a package that is not a workspace member', ({ expect }) => {
    const member = build.packageName();
    const output = metadataOutput({
      members: [{ name: member }],
      others: [{ name: build.packageName() }],
    });

    expect(crateNamesOf(exited(output))).toStrictEqual([member]);
  });

  it('lists a crate\'s binary targets, sorted', ({ expect }) => {
    const output = metadataOutput({
      members: [{
        name: build.packageName(),
        targets: [{ kind: ['bin'], name: 'zeta' }, { kind: ['bin'], name: 'alpha' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'binaries'], ['alpha', 'zeta']);
  });

  // Only a binary target leaves a file to install; the rest build libraries or test harnesses
  it('leaves every other kind of target out of the binaries', ({ expect }) => {
    const binary = build.packageName();
    const kinds = ['lib', 'rlib', 'proc-macro', 'test', 'example', 'bench', 'custom-build'];
    const output = metadataOutput({
      members: [{
        name: build.packageName(),
        targets: [
          ...kinds.map(kind => ({ kind: [kind], name: `${kind}-target` })),
          { kind: ['bin'], name: binary },
        ],
      }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'binaries'], [binary]);
  });

  it('reads a crate declaring publish = false as not for crates.io', ({ expect }) => {
    const output = metadataOutput({ members: [{ name: build.packageName(), publish: [] }] });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'isCratesIoPublishable'], false);
  });

  it('reads a crate restricted to other registries as not for crates.io', ({ expect }) => {
    const output = metadataOutput({
      members: [{ name: build.packageName(), publish: ['internal'] }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'isCratesIoPublishable'], false);
  });

  it('reads a crate whose registries include crates.io as for crates.io', ({ expect }) => {
    const output = metadataOutput({
      members: [{ name: build.packageName(), publish: ['crates-io', 'internal'] }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'isCratesIoPublishable'], true);
  });

  it('reports the directory cargo builds into', ({ expect }) => {
    const targetDirectory = `/fake/root/${build.packageName()}/target`;
    const output = metadataOutput({ members: [{ name: build.packageName() }], targetDirectory });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty('targetDirectory', targetDirectory);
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

// Writes a crate named `name` to `dir` under `rootDir`, its sources at `sources` under src/
const writeCrate = (
  rootDir: string,
  dir: string,
  name: string,
  sources: readonly string[] = ['lib.rs'],
): void => {
  mkdirSync(path.join(rootDir, dir, 'src', 'bin'), { recursive: true });
  writeFileSync(
    path.join(rootDir, dir, 'Cargo.toml'),
    `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n`,
  );
  for (const source of sources) {
    writeFileSync(path.join(rootDir, dir, 'src', source), 'fn main() {}\n');
  }
};

describe.concurrent('cargoMetadata probe', () => {
  // A root without a Cargo workspace never starts cargo, so a repository without it is unaffected
  it('collects nothing where the root holds no Cargo workspace', ({ expect }) => {
    const dir = createTempDir();

    expect(cargoMetadata.collect({ capabilities: new Set(), dir, miseFiles: [] }))
      .toStrictEqual({ kind: 'absent' });
  });

  it('reads the crates of a real Cargo workspace', { tags: ['slow'] }, ({ expect }) => {
    const dir = realpathSync(createTempDir());
    const name = build.packageName();
    writeFileSync(
      path.join(dir, 'Cargo.toml'),
      '[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/skipped"]\nresolver = "2"\n',
    );
    writeCrate(dir, 'crates/kept', name, ['main.rs', 'bin/zz-extra.rs']);
    writeCrate(dir, 'crates/skipped', `${name}-skipped`);

    const source = { capabilities: new Set([cargoWorkspace]), dir, miseFiles: [] };

    expect(cargoMetadata.collect(source)).toStrictEqual({
      crates: [{
        archive: { kind: 'none' },
        binaries: [name, 'zz-extra'],
        isCratesIoPublishable: true,
        name,
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: path.join(dir, 'target'),
    });
  });
});

import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { fromRoot } from '#src/tasks/leaf.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { type CargoMetadata, type Crate, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { releaseBuildOverrides } from '#src/toolchains/rust/release-build.js';
import { createTempDir, makeDiscovery, makePackage } from '#test/helpers.js';

// A root Cargo workspace for which cargo reported `metadata`, built from the root directory
const workspaceWith = (metadataAt: (rootDir: string) => CargoMetadata): WorkspaceDiscovery => {
  const rootDir = createTempDir();

  return {
    ...makeDiscovery([makePackage()], {
      capabilities: new Set([cargoWorkspace]),
      probes: new Map([[cargoMetadata, metadataAt(rootDir)]]),
    }),
    rootDir,
  };
};

// A root Cargo workspace of `crates`, built into `targetDir` under the root
const workspaceOf = (crates: readonly Crate[], targetDir = 'target'): WorkspaceDiscovery =>
  workspaceWith(rootDir => ({
    crates,
    kind: 'resolved',
    targetDirectory: path.join(rootDir, targetDir),
  }));

const releaseBuild = (name: string) =>
  ['cargo', 'build', '--release', '--locked', `--package=${name}`];

describe.concurrent(releaseBuildOverrides, () => {
  it('builds a binary crate for release, caching its binary', ({ expect }) => {
    const name = build.packageName();
    const binary = build.packageName();
    const file = `target/release/${binary}`;
    const crates: readonly Crate[] = [{
      archive: { kind: 'none' },
      binaries: [binary],
      isCratesIoPublishable: true,
      name,
      version: '0.1.0',
    }];

    expect(releaseBuildOverrides(workspaceOf(crates))).toStrictEqual([{
      command: releaseBuild(name),
      outputs: [fromRoot(file), fromRoot(`${file}.exe`)],
      package: name,
      task: 'build',
    }]);
  });

  it('caches every binary of a crate', ({ expect }) => {
    const name = build.packageName();
    const discovery = workspaceOf([
      {
        archive: { kind: 'none' },
        binaries: ['first', 'second'],
        isCratesIoPublishable: true,
        name,
        version: '0.1.0',
      },
    ]);

    expect(releaseBuildOverrides(discovery)).toHaveProperty([0, 'outputs'], [
      fromRoot('target/release/first'),
      fromRoot('target/release/first.exe'),
      fromRoot('target/release/second'),
      fromRoot('target/release/second.exe'),
    ]);
  });

  // A library leaves nothing to install, so turbo's own uncached dev build stays
  it('leaves a crate without a binary on turbo\'s build', ({ expect }) => {
    const binaryCrate = build.packageName();
    const crates: readonly Crate[] = [
      {
        archive: { kind: 'none' },
        binaries: [],
        isCratesIoPublishable: true,
        name: build.packageName(),
        version: '0.1.0',
      },
      {
        archive: { kind: 'none' },
        binaries: ['bin'],
        isCratesIoPublishable: true,
        name: binaryCrate,
        version: '0.1.0',
      },
    ];

    expect(releaseBuildOverrides(workspaceOf(crates)).map(override => override.package))
      .toStrictEqual([binaryCrate]);
  });

  it('caches the binaries under a moved target directory', ({ expect }) => {
    const crates: readonly Crate[] = [{
      archive: { kind: 'none' },
      binaries: ['bin'],
      isCratesIoPublishable: true,
      name: build.packageName(),
      version: '0.1.0',
    }];
    const discovery = workspaceOf(crates, 'dist/target');

    expect(releaseBuildOverrides(discovery)).toHaveProperty(
      [0, 'outputs', 0],
      fromRoot('dist/target/release/bin'),
    );
  });

  // turbo caches only inside the repository, so a hit there would restore no binary
  it('builds nothing for release into a target directory outside the repository', ({ expect }) => {
    const discovery = workspaceWith(rootDir => ({
      crates: [{
        archive: { kind: 'none' },
        binaries: ['bin'],
        isCratesIoPublishable: true,
        name: build.packageName(),
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: path.join(path.dirname(rootDir), build.packageName(), 'target'),
    }));

    expect(releaseBuildOverrides(discovery)).toStrictEqual([]);
  });

  it('builds nothing for release where cargo metadata failed', ({ expect }) => {
    const discovery = workspaceWith(() => ({ kind: 'failed', message: build.packageName() }));

    expect(releaseBuildOverrides(discovery)).toStrictEqual([]);
  });
});

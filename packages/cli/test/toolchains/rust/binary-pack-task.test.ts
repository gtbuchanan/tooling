import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { taskSubCommands } from '#src/tasks/toolchain.js';
import type { BinaryArchive } from '#src/toolchains/rust/binary-archive.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import type { CargoMetadata } from '#src/toolchains/rust/metadata.js';
import { cargoWorkspaceWith, namedWorkspace } from '#test/toolchains/rust/workspace-discovery.js';

const turboSettings = (discovery: WorkspaceDiscovery) => rustToolchain.turbo?.(discovery);

const workspaceArchiving = (archive: BinaryArchive): CargoMetadata => ({
  crates: [{
    archive,
    binaries: ['tool'],
    isCratesIoPublishable: false,
    name: build.packageName(),
    version: '0.1.0',
  }],
  kind: 'resolved',
  targetDirectory: '/fake/target',
});

const overriddenTasks = (metadata: CargoMetadata): readonly string[] =>
  turboSettings(namedWorkspace(build.packageName(), metadata))?.overrides
    ?.map(({ task }) => task) ?? [];

describe.concurrent('rustToolchain pack:binaries', () => {
  it('archives the crates\' binaries through gtb into dist/packages/binaries', ({ expect }) => {
    const name = build.packageName();
    const metadata = workspaceArchiving({
      bins: ['tool'],
      generate: [],
      include: [],
      kind: 'archived',
    });

    expect(turboSettings(namedWorkspace(name, metadata))?.overrides).toContainEqual({
      command: ['gtb', 'task', 'pack:binaries'],
      dependsOn: [],
      env: [
        'CARGO_BUILD_*',
        'CARGO_ENCODED_RUSTFLAGS',
        'CARGO_PROFILE_*',
        'CARGO_TARGET_*',
        'RUSTC',
        'RUSTC_WRAPPER',
        'RUSTDOCFLAGS',
        'RUSTFLAGS',
        'RUSTUP_TOOLCHAIN',
      ],
      outputs: ['dist/packages/binaries/**'],
      package: name,
      passThroughEnv: ['CARGO_HOME', 'RUSTUP_HOME'],
      task: 'pack:binaries',
    });
  });

  it('registers the leaf pack:binaries runs', ({ expect }) => {
    expect(Object.keys(taskSubCommands([rustToolchain]))).toContain('pack:binaries');
  });

  it('archives nothing where no crate ships binary archives', ({ expect }) => {
    expect(overriddenTasks(workspaceArchiving({ kind: 'none' }))).not.toContain('pack:binaries');
  });

  // The leaf fails with the reason, so a table gtb can't follow fails CI rather than shipping none
  it('runs the leaf where a crate\'s binary archives are invalid', ({ expect }) => {
    const metadata = workspaceArchiving({ kind: 'invalid', message: build.packageName() });

    expect(overriddenTasks(metadata)).toContain('pack:binaries');
  });

  it('archives the binaries from pack', ({ expect }) => {
    expect(turboSettings(cargoWorkspaceWith(''))?.tasks)
      .toContainEqual({ aggregates: ['pack'], name: 'pack:binaries' });
  });
});

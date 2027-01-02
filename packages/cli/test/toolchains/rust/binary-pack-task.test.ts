import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { taskSubCommands } from '#src/tasks/toolchain.js';
import type { BinaryArchive } from '#src/toolchains/rust/binary-archive.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import type { CargoMetadata } from '#src/toolchains/rust/metadata.js';
import { namedWorkspace } from '#test/toolchains/rust/workspace-discovery.js';

const [linux, macos, windows] =
  ['x86_64-unknown-linux-gnu', 'aarch64-apple-darwin', 'x86_64-pc-windows-msvc'];

const turboSettings = (discovery: WorkspaceDiscovery) => rustToolchain.turbo?.(discovery);

const archiving = (targets: readonly string[]): BinaryArchive =>
  ({ bins: ['tool'], generate: [], include: [], kind: 'archived', targets });

const workspaceArchiving = (...archives: readonly BinaryArchive[]): CargoMetadata => ({
  crates: archives.map(archive => ({
    archive,
    binaries: ['tool'],
    isCratesIoPublishable: false,
    name: build.packageName(),
    version: '0.1.0',
  })),
  kind: 'resolved',
  targetDirectory: '/fake/target',
});

const overriddenTasks = (metadata: CargoMetadata): readonly string[] =>
  turboSettings(namedWorkspace(build.packageName(), metadata))?.overrides
    ?.map(({ task }) => task) ?? [];

describe.concurrent('rustToolchain binary archive tasks', () => {
  it('archives a target\'s binaries through gtb into dist/packages/binaries', ({ expect }) => {
    const name = build.packageName();
    const metadata = workspaceArchiving(archiving([macos]));

    expect(turboSettings(namedWorkspace(name, metadata))?.overrides).toContainEqual({
      command: ['gtb', 'task', 'pack:cargo:binaries', `--target=${macos}`],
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
      outputs: [`dist/packages/binaries/*-${macos}.tar.gz`],
      package: name,
      passThroughEnv: ['CARGO_HOME', 'RUSTUP_HOME'],
      task: `pack:cargo:${macos}`,
    });
  });

  it('keeps only a Windows target\'s zips', ({ expect }) => {
    const name = build.packageName();
    const metadata = workspaceArchiving(archiving([windows]));

    expect(turboSettings(namedWorkspace(name, metadata))?.overrides).toContainEqual(
      expect.objectContaining({ outputs: [`dist/packages/binaries/*-${windows}.zip`] }),
    );
  });

  it('archives from pack each target a crate declares, once each', ({ expect }) => {
    const metadata = workspaceArchiving(archiving([macos, linux]), archiving([linux]));
    const tasks = turboSettings(namedWorkspace(build.packageName(), metadata))?.tasks
      ?.filter(({ name }) => name.startsWith('pack:cargo:'));

    expect(tasks).toStrictEqual([
      { aggregates: ['pack'], name: `pack:cargo:${macos}` },
      { aggregates: ['pack'], name: `pack:cargo:${linux}` },
    ]);
  });

  it('registers the leaf each target\'s task runs', ({ expect }) => {
    expect(Object.keys(taskSubCommands([rustToolchain]))).toContain('pack:cargo:binaries');
  });

  it('archives nothing where no crate ships binary archives', ({ expect }) => {
    expect(overriddenTasks(workspaceArchiving({ kind: 'none' })))
      .not.toContainEqual(expect.stringMatching(/^pack:cargo:/v));
  });
});

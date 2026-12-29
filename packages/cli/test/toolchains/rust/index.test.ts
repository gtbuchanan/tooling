import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { taskSubCommands, toolchainTurboSettings } from '#src/tasks/toolchain.js';
import { toolchains } from '#src/toolchains/index.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { createTempDir, makeDiscovery, makePackage } from '#test/helpers.js';

const turboSettings = (discovery: WorkspaceDiscovery) => rustToolchain.turbo?.(discovery);

const noCrates: CargoMetadata = { crates: [], kind: 'resolved', targetDirectory: '/fake/target' };

// A root Cargo workspace whose manifest ends with `rest`, for which cargo reported `metadata`
const cargoWorkspaceWith = (
  rest: string,
  metadata: CargoMetadata = noCrates,
): WorkspaceDiscovery => {
  const rootDir = createTempDir();
  writeFileSync(path.join(rootDir, 'Cargo.toml'), `[workspace]\nmembers = ["crates/*"]\n${rest}`);

  return {
    ...makeDiscovery([makePackage()], {
      capabilities: new Set([cargoWorkspace]),
      probes: new Map([[cargoMetadata, metadata]]),
    }),
    rootDir,
  };
};

// A root Cargo workspace whose manifest names it `name`, for which cargo reported `metadata`
const namedWorkspace = (name: string, metadata: CargoMetadata = noCrates): WorkspaceDiscovery =>
  cargoWorkspaceWith(`\n[workspace.metadata]\nname = "${name}"\n`, metadata);

const workspaceLint = (name: string) => ({
  command: ['cargo', 'clippy', '--workspace', '--locked', '--all-targets', '--', '-D', 'warnings'],
  dependsOn: [],
  package: name,
  task: 'lint',
});

describe.concurrent('rustToolchain turbo settings', () => {
  it('lints every target of the workspace from its own lint, denying warnings', ({ expect }) => {
    const name = build.packageName();

    const command = ['cargo', 'clippy', '--workspace', '--locked', '--all-targets'];

    expect(turboSettings(namedWorkspace(name))?.overrides).toContainEqual(expect.objectContaining({
      command: [...command, '--', '-D', 'warnings'],
      package: name,
      task: 'lint',
    }));
  });

  /*
   * The workspace package sits at the root, so the JavaScript tasks it
   * inherits hash every file there into its lint, though none has a command.
   */
  it('lints the workspace without waiting on JavaScript tasks', ({ expect }) => {
    const name = build.packageName();

    expect(turboSettings(namedWorkspace(name))?.overrides)
      .toContainEqual(expect.objectContaining({ dependsOn: [], package: name, task: 'lint' }));
  });

  it('checks the workspace after its own lint and tests alone', ({ expect }) => {
    const name = build.packageName();

    expect(turboSettings(namedWorkspace(name))?.overrides).toContainEqual({
      dependsOn: ['lint', 'test'],
      package: name,
      task: 'check',
    });
  });

  it('runs the workspace\'s tests through gtb\'s coverage command', ({ expect }) => {
    const name = build.packageName();

    expect(turboSettings(namedWorkspace(name))?.overrides).toContainEqual({
      command: ['gtb', 'task', 'test:cargo'],
      outputs: ['dist/coverage/cargo/**'],
      package: name,
      reports: [{ format: 'lcov', kind: 'coverage', path: 'dist/coverage/cargo/lcov.info' }],
      task: 'test',
    });
  });

  // The leaf copies the archives out of cargo's target directory, which config can move
  it('packages the crates bound for crates.io through gtb into dist/packages/cargo', ({
    expect,
  }) => {
    const name = build.packageName();
    const metadata: CargoMetadata = {
      crates: [{
        archive: { kind: 'none' },
        binaries: [],
        isCratesIoPublishable: true,
        name: build.packageName(),
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: '/fake/target',
    };

    expect(turboSettings(namedWorkspace(name, metadata))?.overrides).toContainEqual({
      command: ['gtb', 'task', 'pack:cargo'],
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
      outputs: ['dist/packages/cargo/**'],
      package: name,
      passThroughEnv: ['CARGO_HOME', 'RUSTUP_HOME'],
      task: 'pack:cargo',
    });
  });

  it('registers the leaf pack:cargo runs', ({ expect }) => {
    expect(Object.keys(taskSubCommands([rustToolchain]))).toContain('pack:cargo');
  });

  it('packs nothing where no crate is publishable', ({ expect }) => {
    const metadata: CargoMetadata = {
      crates: [{
        archive: { kind: 'none' },
        binaries: [],
        isCratesIoPublishable: false,
        name: build.packageName(),
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: '/fake/target',
    };
    const tasks = turboSettings(namedWorkspace(build.packageName(), metadata))?.overrides
      ?.map(({ task }) => task);

    expect(tasks).not.toContain('pack:cargo');
  });

  it('packs nothing where cargo metadata failed', ({ expect }) => {
    const metadata: CargoMetadata = { kind: 'failed', message: 'cargo metadata failed' };
    const tasks = turboSettings(namedWorkspace(build.packageName(), metadata))?.overrides
      ?.map(({ task }) => task);

    expect(tasks).not.toContain('pack:cargo');
  });

  it('packs the workspace from pack', ({ expect }) => {
    const discovery = cargoWorkspaceWith('');

    expect(turboSettings(discovery)?.tasks)
      .toContainEqual({ aggregates: ['pack'], name: 'pack:cargo' });
  });

  // The report the test override declares is what pulls in the upload
  it('uploads the workspace\'s coverage to Codecov', ({ expect }) => {
    const name = build.packageName();

    expect(toolchainTurboSettings(toolchains, namedWorkspace(name)).overrides)
      .toContainEqual(expect.objectContaining({ package: name, task: 'coverage:codecov:upload' }));
  });

  // A run filtered to one crate must reject what the workspace run rejects
  it('lints every target of each member crate, denying warnings', ({ expect }) => {
    const crate = build.packageName();
    const discovery = namedWorkspace(build.packageName(), {
      crates: [{
        archive: { kind: 'none' },
        binaries: [],
        isCratesIoPublishable: true,
        name: crate,
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: '/fake/target',
    });

    const command = ['cargo', 'clippy', `--package=${crate}`, '--locked', '--all-targets'];

    expect(turboSettings(discovery)?.overrides).toContainEqual({
      command: [...command, '--', '-D', 'warnings'],
      package: crate,
      task: 'lint',
    });
  });

  // gtb verify reports the failure, so sync still writes what it can
  it('keeps turbo\'s clippy in each crate where cargo metadata failed', ({ expect }) => {
    const name = build.packageName();
    const discovery = namedWorkspace(name, { kind: 'failed', message: build.packageName() });

    const overrides = turboSettings(discovery)?.overrides ?? [];
    const lintOverrides = overrides.filter(({ task }) => task === 'lint');

    expect(lintOverrides).toStrictEqual([workspaceLint(name)]);
  });

  it('builds a binary crate for release from its build', ({ expect }) => {
    const crate = build.packageName();
    const discovery = namedWorkspace(build.packageName());
    const metadata: CargoMetadata = {
      crates: [{
        archive: { kind: 'none' },
        binaries: [build.packageName()],
        isCratesIoPublishable: true,
        name: crate,
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: path.join(discovery.rootDir, 'target'),
    };
    const probes = new Map([[cargoMetadata, metadata]]);

    expect(turboSettings({ ...discovery, root: { ...discovery.root, probes } })?.overrides)
      .toContainEqual(expect.objectContaining({ package: crate, task: 'build' }));
  });

  it('collects cargo metadata at the root', ({ expect }) => {
    expect(rustToolchain.probes).toStrictEqual([cargoMetadata]);
  });

  // turbo names the workspace package from the metadata, so there is nothing to key it to
  it('overrides nothing for a workspace without a metadata name', ({ expect }) => {
    const discovery = cargoWorkspaceWith('\n[workspace.metadata]\nowner = "someone"\n');

    expect(turboSettings(discovery)).toHaveProperty('overrides', []);
  });

  it('turns on Cargo workspaces where the root is a Cargo workspace', ({ expect }) => {
    const discovery = cargoWorkspaceWith('');

    expect(turboSettings(discovery)).toHaveProperty(
      'futureFlags',
      ['experimentalCargoWorkspaces'],
    );
  });

  /*
   * turbo disables caching for Cargo tasks wherever Cargo config exists
   * outside the repository, even config that changes no output.
   */
  it('runs under the aggregates Cargo commands back', ({ expect }) => {
    const discovery = cargoWorkspaceWith('');

    expect(turboSettings(discovery)).toHaveProperty('runsUnder', ['check', 'lint']);
  });

  /*
   * coverage:merge assembles the coverage CI uploads, replaying each test
   * from cache to restore its report, so the workspace's lcov joins it too.
   */
  it('runs turbo\'s built-in Cargo test from check and coverage:merge', ({ expect }) => {
    const discovery = cargoWorkspaceWith('');

    expect(turboSettings(discovery)?.tasks)
      .toContainEqual({ aggregates: ['check', 'coverage:merge'], name: 'test' });
  });

  it('asks for nothing where only a package is a Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([cargoWorkspace]) })]);

    expect(turboSettings(discovery)).toStrictEqual({});
  });
});

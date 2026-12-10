import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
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

const cargoTasks = ['check', 'lint', 'test'] as const;

// The workspace package's task, doing nothing itself but waiting on each crate's
const fanOut = (name: string, task: string) => ({
  command: ['rustc', '--version'],
  extraDependsOn: [`^${task}`],
  package: name,
  task,
});

describe.concurrent('rustToolchain turbo settings', () => {
  // A crate edit then reruns only that crate's task, where a workspace-wide command reruns all
  it.for(cargoTasks)('runs each crate\'s own %s from the workspace\'s', (task, { expect }) => {
    const name = build.packageName();

    expect(turboSettings(namedWorkspace(name))?.overrides).toContainEqual(fanOut(name, task));
  });

  // A run filtered to one crate must reject what the workspace run rejects
  it('lints every target of each member crate, denying warnings', ({ expect }) => {
    const crate = build.packageName();
    const discovery = namedWorkspace(build.packageName(), {
      crates: [{ binaries: [], name: crate }],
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

    expect(turboSettings(discovery))
      .toHaveProperty('overrides', cargoTasks.map(task => fanOut(name, task)));
  });

  it('builds a binary crate for release from its build', ({ expect }) => {
    const crate = build.packageName();
    const discovery = namedWorkspace(build.packageName());
    const metadata: CargoMetadata = {
      crates: [{ binaries: [build.packageName()], name: crate }],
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

  it('runs turbo\'s built-in Cargo test from check', ({ expect }) => {
    const discovery = cargoWorkspaceWith('');

    expect(turboSettings(discovery)).toHaveProperty(
      'tasks',
      [{ aggregate: 'check', name: 'test' }],
    );
  });

  it('asks for nothing where only a package is a Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([cargoWorkspace]) })]);

    expect(turboSettings(discovery)).toStrictEqual({});
  });
});

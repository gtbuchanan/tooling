import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import { createTempDir, makeDiscovery, makePackage } from '#test/helpers.js';

const turboSettings = (discovery: WorkspaceDiscovery) => rustToolchain.turbo?.(discovery);

// A root Cargo workspace whose manifest ends with `rest`
const cargoWorkspaceWith = (rest: string): WorkspaceDiscovery => {
  const rootDir = createTempDir();
  writeFileSync(path.join(rootDir, 'Cargo.toml'), `[workspace]\nmembers = ["crates/*"]\n${rest}`);

  return {
    ...makeDiscovery([makePackage()], { capabilities: new Set([cargoWorkspace]) }),
    rootDir,
  };
};

// A root Cargo workspace whose manifest names it `name`
const namedWorkspace = (name: string): WorkspaceDiscovery =>
  cargoWorkspaceWith(`\n[workspace.metadata]\nname = "${name}"\n`);

describe.concurrent('rustToolchain turbo settings', () => {
  it('lints every target of the workspace from its own lint, denying warnings', ({ expect }) => {
    const name = build.packageName();

    const command = ['cargo', 'clippy', '--workspace', '--locked', '--all-targets'];

    expect(turboSettings(namedWorkspace(name))).toHaveProperty('overrides', [{
      command: [...command, '--', '-D', 'warnings'],
      package: name,
      task: 'lint',
    }]);
  });

  // turbo names the workspace package from the metadata, so there is nothing to key it to
  it('overrides nothing for a workspace without a metadata name', ({ expect }) => {
    const discovery = cargoWorkspaceWith('\n[workspace.metadata]\nowner = "someone"\n');

    expect(turboSettings(discovery)).toHaveProperty('overrides', []);
  });

  it('turns on Cargo workspaces where the root is a Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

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
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

    expect(turboSettings(discovery)).toHaveProperty('runsUnder', ['check', 'lint']);
  });

  it('runs turbo\'s built-in Cargo test from check', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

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

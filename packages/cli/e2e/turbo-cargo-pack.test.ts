import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createProjectFixture } from '@gtbuchanan/test-utils';
import { describe, it } from 'vitest';
import {
  addDependentCrate,
  hasArchive,
  packArgs,
  writeCargoWorkspace,
} from './cargo-workspace.js';

/*
 * Drives real turbo and cargo through `pack:cargo` over a Cargo workspace
 * `gtb sync` configured, since only a real `cargo package` shows which
 * crates it accepts. Needs `cargo` and `rustc` on PATH.
 */

describe('Cargo workspaces through pack', () => {
  it('writes each crate\'s archive from pack', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).toSucceed();
    expect(hasArchive(workspace, workspace.crateName)).toBe(true);
  });

  // The CI artifact reads the archives, which a cache hit has to put back
  it('restores the crates\' archives from cache', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    await fixture.run('gtb', packArgs(workspace));
    rmSync(path.join(workspace.dir, 'dist'), { force: true, recursive: true });

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result.stdout).toContain(`${workspace.workspaceName}:pack:cargo: cache hit`);
    expect(hasArchive(workspace, workspace.crateName)).toBe(true);
  });

  it('fails pack on a crate whose archive leaves out its source', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const manifest = path.join(workspace.dir, 'crates', workspace.crateName, 'Cargo.toml');
    writeFileSync(manifest, `${readFileSync(manifest, 'utf8')}include = ["Cargo.toml"]\n`);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).not.toSucceed();
    expect(result.stdout).toContain('no targets specified in the manifest');
  });

  // cargo refuses to package a path dependency without a version, as an internal crate's may be
  it('packs beside an internal crate with a versionless path dependency', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    addDependentCrate(workspace, {
      dependency: `{ path = "../${workspace.crateName}" }`,
      packageLines: ['publish = false'],
    });
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).toSucceed();
  });

  // cargo serves the sibling from the archive it built moments before, in the same run
  it('packs a crate depending on a sibling crates.io doesn\'t hold yet', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const dependent = addDependentCrate(workspace, {
      dependency: `{ path = "../${workspace.crateName}", version = "0.1.0" }`,
      packageLines: [],
    });
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).toSucceed();
    expect(hasArchive(workspace, dependent)).toBe(true);
  });

  // turbo hashes no Cargo environment for a task name of gtb's, so pack:cargo names its own
  it('reruns pack:cargo when RUSTFLAGS changes', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    await fixture.run('gtb', packArgs(workspace));

    const result = await fixture.run('gtb', packArgs(workspace), {
      env: { RUSTFLAGS: '--cfg gtb_e2e' },
    });

    expect(result.stdout).toContain(`${workspace.workspaceName}:pack:cargo: cache miss`);
  });

  // gtb publishes to crates.io alone, so verifies only what goes there
  it('packs beside a crate restricted to another registry', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    addDependentCrate(workspace, {
      dependency: `{ path = "../${workspace.crateName}", version = "0.1.0" }`,
      packageLines: ['publish = ["internal"]'],
    });
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).toSucceed();
  });

  // cargo refuses one run over crates whose `publish` lists disagree, unless told the registry
  it('packs crates whose publish lists differ but include crates.io', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    addDependentCrate(workspace, {
      dependency: `{ path = "../${workspace.crateName}", version = "0.1.0" }`,
      packageLines: ['publish = ["crates-io", "internal"]'],
    });
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace));

    expect(result).toSucceed();
  });
});

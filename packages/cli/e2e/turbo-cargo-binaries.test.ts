import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { createProjectFixture } from '@gtbuchanan/test-utils';
import { describe, it } from 'vitest';
import {
  addBinaryCrate,
  binaryArchivesOf,
  hostTarget,
  packArgs,
  writeCargoWorkspace,
  zigbuildStubEnv,
} from './cargo-workspace.js';

/*
 * Drives real turbo, cargo and rustc through the host target's
 * `pack:cargo:<target>` task over a Cargo workspace `gtb sync` configured,
 * since only a real release build shows where cargo leaves the binaries.
 * Needs `cargo` and `rustc` on PATH; zigbuild is a stub for `cargo build`.
 */

const archiveName = (crate: string): string => {
  const target = hostTarget();
  const extension = target.includes('-windows-') ? 'zip' : 'tar.gz';

  return `${crate}-0.1.0-${target}.${extension}`;
};

describe('Cargo binary archives through pack', () => {
  it('archives a crate\'s binaries for the host\'s target from pack', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const env = zigbuildStubEnv(fixture.projectDir);
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const crate = addBinaryCrate(workspace, ['README.txt']);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace), { env });

    expect(result).toSucceed();
    expect(binaryArchivesOf(workspace)).toStrictEqual([archiveName(crate)]);
  });

  // The CI artifact reads the archives, which a cache hit has to put back
  it('restores the archives from cache', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const env = zigbuildStubEnv(fixture.projectDir);
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const crate = addBinaryCrate(workspace, []);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    await fixture.run('gtb', packArgs(workspace), { env });
    rmSync(path.join(workspace.dir, 'dist'), { force: true, recursive: true });

    const result = await fixture.run('gtb', packArgs(workspace), { env });

    const task = `${workspace.workspaceName}:pack:cargo:${hostTarget()}`;

    expect(result.stdout).toContain(`${task}: cache hit`);
    expect(binaryArchivesOf(workspace)).toStrictEqual([archiveName(crate)]);
  });

  it('packs a file another of the crate\'s binaries prints', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const env = zigbuildStubEnv(fixture.projectDir);
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const crate = addBinaryCrate(workspace, [], 'tool.json');
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    await fixture.run('gtb', packArgs(workspace), { env });

    const archive = path.join(workspace.dir, 'dist', 'packages', 'binaries', archiveName(crate));
    const extracted = spawnSync('tar', ['-xOf', archive, 'tool.json'], { encoding: 'utf8' });

    expect(extracted.stdout).toBe('generated\n');
  });

  it('fails pack on an included file the crate lacks', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const env = zigbuildStubEnv(fixture.projectDir);
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    const crate = addBinaryCrate(workspace, ['missing.json']);
    rmSync(path.join(workspace.dir, 'crates', crate, 'missing.json'));
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', packArgs(workspace), { env });

    expect(result).not.toSucceed();
    expect(result.stdout).toContain('missing.json');
  });
});

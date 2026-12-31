import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createProjectFixture } from '@gtbuchanan/test-utils';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import {
  checkArgs,
  isAndroid,
  lcovOf,
  writeCargoWorkspace,
  writeLintedRootCargoWorkspace,
  writeText,
} from './cargo-workspace.js';

/*
 * Drives real turbo and cargo over a Cargo workspace `gtb sync` configured,
 * because what the Rust toolchain promises is only visible in a run: turbo
 * discovering the crates and caching a Cargo task while Cargo config sits
 * outside the repository, which turbo would otherwise leave uncached.
 * Needs `cargo` and `rustc` on PATH.
 */

/*
 * One at a time: the fixtures sit outside this repository, so its rust pin
 * doesn't reach them and cargo-llvm-cov adds llvm-tools-preview to the
 * machine's own rustup toolchain on first use. Concurrent tests then race
 * that one shared install, and every one but the first fails on rustup's
 * file conflict.
 */
const ManifestSchema = v.object({ scripts: v.record(v.string(), v.string()) });

const DryRunTaskSchema = v.object({
  command: v.string(),
  inputs: v.record(v.string(), v.string()),
  taskId: v.string(),
});

const DryRunSchema = v.object({ tasks: v.array(DryRunTaskSchema) });

describe('Cargo workspaces through turbo', () => {
  /*
   * turbo reads a single-package root beside a Cargo workspace as the
   * monorepo root `//`, which runs only the tasks keyed as its own. The
   * fixture installs no ESLint, so turbo plans the run without starting it.
   */
  it('runs a single-package root\'s lint:eslint under lint', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const dir = path.join(fixture.projectDir, 'workspace');
    const workspace = writeLintedRootCargoWorkspace(dir);
    const sync = await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    expect(sync).toSucceed();

    const manifestText = readFileSync(path.join(workspace.dir, 'package.json'), 'utf8');
    const { scripts } = v.parse(ManifestSchema, JSON.parse(manifestText));
    const dryRunArgs = ['turbo', '--cwd', workspace.dir, 'run', 'lint', '--dry=json'];
    const dryRun = await fixture.run('gtb', dryRunArgs);

    expect(dryRun).toSucceed();

    const planned = v.parse(DryRunSchema, JSON.parse(dryRun.stdout)).tasks
      .map(({ command, taskId }) => ({ command, taskId }));

    expect(planned).toContainEqual({ command: scripts['lint:eslint'], taskId: '//#lint:eslint' });
  });

  /*
   * The root's ESLint lints the crates' Markdown, so an edit there has to
   * miss its cache. turbo's hash also moves with an internal-dependency salt
   * that is no correctness mechanism, so this reads the hashed inputs.
   */
  it('hashes a crate\'s Markdown into a single-package root\'s lint:eslint', async ({
    expect,
  }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const dir = path.join(fixture.projectDir, 'workspace');
    const workspace = writeLintedRootCargoWorkspace(dir);
    const readmePath = `crates/${workspace.crateName}/README.md`;
    writeText(workspace.dir, readmePath, '# Crate\n');
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    const args = ['turbo', '--cwd', workspace.dir, 'run', 'lint', '--dry=json'];
    const { stdout } = await fixture.run('gtb', args);
    const rootLint = v.parse(DryRunSchema, JSON.parse(stdout)).tasks
      .find(({ taskId }) => taskId === '//#lint:eslint');

    expect(Object.keys(rootLint?.inputs ?? {})).toContain(readmePath);
  });

  it('fails check on a clippy warning in test code', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    // clippy's useless_vec, which turbo's own clippy never sees in a test module
    writeText(workspace.dir, `crates/${workspace.crateName}/src/lib.rs`, [
      'pub fn answer() -> u32 { 42 }',
      '',
      '#[cfg(test)]',
      'mod tests {',
      '    #[test]',
      '    fn answers() { let answers = vec![super::answer()]; assert_eq!(answers.len(), 1); }',
      '}',
      '',
    ].join('\n'));
    const sync = await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    expect(sync).toSucceed();

    const result = await fixture.run('gtb', checkArgs(workspace));

    expect(result).not.toSucceed();
    expect(result.stdout).toContain('useless use of `vec!`');
  });

  /*
   * Without the ESLint package no leaf declares `lint` or `check`, so the
   * Rust toolchain alone has to.
   */
  it.for([
    { shape: 'beside an ESLint package', hasEslintPackage: true },
    { shape: 'with no JavaScript leaves', hasEslintPackage: false },
  ])('caches check\'s Cargo tasks $shape', async ({ hasEslintPackage }, { expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(
      path.join(fixture.projectDir, 'workspace'),
      hasEslintPackage,
    );
    /*
     * cargo reads config from every directory above the one it runs in, so
     * this stands in for a ~/.cargo/config.toml without touching the real
     * one. It changes nothing a build produces.
     */
    writeText(fixture.projectDir, '.cargo/config.toml', '[net]\ngit-fetch-with-cli = true\n');

    const sync = await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    expect(sync).toSucceed();

    const args = checkArgs(workspace);
    const first = await fixture.run('gtb', args);

    expect(first).toSucceed();
    expect(first.stdout).toContain(`${workspace.workspaceName}:lint: cache miss`);
    expect(first.stdout).toContain(`${workspace.workspaceName}:check: cache miss`);
    expect(first.stdout).toContain(`${workspace.workspaceName}:test: cache miss`);
    expect(first.stdout).toContain(`Checking ${workspace.crateName}`);
    expect(first.stdout).toContain('test answers ... ok');
    expect(existsSync(path.join(workspace.dir, 'target'))).toBe(true);

    const second = await fixture.run('gtb', args);

    expect(second).toSucceed();
    expect(second.stdout).toContain(`${workspace.workspaceName}:lint: cache hit`);
    expect(second.stdout).toContain(`${workspace.workspaceName}:check: cache hit`);
    expect(second.stdout).toContain(`${workspace.workspaceName}:test: cache hit`);
  });

  /*
   * The workspace package sits at the root, where a JavaScript task it
   * depended on hashed every file, so a docs edit reran clippy.
   */
  it('keeps check\'s Cargo tasks cached across an edit outside the crates', async ({
    expect,
  }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), true);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    const args = checkArgs(workspace);
    await fixture.run('gtb', args);
    writeText(workspace.dir, 'README.md', `# ${build.packageName()}\n`);

    const result = await fixture.run('gtb', args);

    expect(result).toSucceed();
    expect(result.stdout).toContain(`${workspace.workspaceName}:lint: cache hit`);
    expect(result.stdout).toContain(`${workspace.workspaceName}:check: cache hit`);
  });

  // Termux's rust can't run instrumented tests (termux/termux-packages#34019)
  it.skipIf(isAndroid)('writes the workspace\'s lcov coverage', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', checkArgs(workspace));

    expect(result).toSucceed();
    expect(readFileSync(lcovOf(workspace), 'utf8'))
      .toContain(`crates/${workspace.crateName}/src/lib.rs`);
  });

  // The upload reads the report, which a cache hit has to put back
  it.skipIf(isAndroid)('restores the lcov coverage from cache', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);
    await fixture.run('gtb', checkArgs(workspace));
    rmSync(path.join(workspace.dir, 'dist'), { force: true, recursive: true });

    const result = await fixture.run('gtb', checkArgs(workspace));

    expect(result.stdout).toContain(`${workspace.workspaceName}:test: cache hit`);
    expect(existsSync(lcovOf(workspace))).toBe(true);
  });

  it.runIf(isAndroid)('runs the workspace\'s tests without coverage on Android', async ({
    expect,
  }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'), false);
    await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    const result = await fixture.run('gtb', checkArgs(workspace));

    expect(result).toSucceed();
    expect(result.stdout).toContain('test answers ... ok');
    expect(existsSync(lcovOf(workspace))).toBe(false);
  });
});

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createProjectFixture } from '@gtbuchanan/test-utils';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';

/*
 * Drives real turbo and cargo over a Cargo workspace `gtb sync` configured,
 * because what the Rust toolchain promises is only visible in a run: turbo
 * discovering the crates and caching a Cargo task while Cargo config sits
 * outside the repository, which turbo would otherwise leave uncached.
 * Needs `cargo` and `rustc` on PATH.
 */

const jsonIndent = 2;

// See turbo-generate.test.ts: keep each fixture's cache to its own directory
const localCacheOnly = '--cache=local:rw';

const writeText = (dir: string, name: string, content: string): void => {
  const filePath = path.join(dir, name);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
};

const writeJson = (dir: string, name: string, data: unknown): void => {
  writeText(dir, name, `${JSON.stringify(data, undefined, jsonIndent)}\n`);
};

interface CargoWorkspace {
  readonly crateName: string;
  readonly dir: string;
  readonly workspaceName: string;
}

/*
 * An ESLint package beside the crates, whose `lint:eslint` leaf would
 * declare `lint` and `check` even without the Rust toolchain.
 */
const writeEslintPackage = (dir: string): Readonly<Record<string, unknown>> => {
  const packageName = build.packageName();
  const pkgPath = `packages/${packageName}`;
  writeJson(dir, `${pkgPath}/package.json`, { name: packageName, version: '0.0.0' });
  writeText(dir, `${pkgPath}/eslint.config.js`, 'export default [];\n');

  // npm never ran in this nested workspace, so its lockfile entries are written by hand
  return {
    [`node_modules/${packageName}`]: { link: true, resolved: pkgPath },
    [pkgPath]: { name: packageName, version: '0.0.0' },
  };
};

/*
 * A monorepo holding a virtual Cargo workspace with one crate, and an ESLint
 * package beside it where asked for.
 */
const writeCargoWorkspace = (dir: string, hasEslintPackage: boolean): CargoWorkspace => {
  const crateName = `${build.packageName()}-crate`;
  const workspaceName = `${build.packageName()}-workspace`;
  const lockedPackages = hasEslintPackage ? writeEslintPackage(dir) : {};
  writeText(dir, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  /*
   * turbo hashes every file it doesn't ignore, and the workspace package's
   * directory is the root, so an unignored target/, .turbo/ or dist/ (where
   * the coverage report lands) would move the hash with each run's own output.
   */
  writeText(dir, '.gitignore', '/.turbo\n/dist\n/target\n');
  writeJson(dir, 'package.json', {
    devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
    name: build.packageName(),
    packageManager: 'npm@11.0.0',
    private: true,
    version: build.semverVersion(),
    workspaces: ['packages/*'],
  });
  writeJson(dir, 'package-lock.json', {
    lockfileVersion: 3,
    packages: { '': { workspaces: ['packages/*'] }, ...lockedPackages },
    requires: true,
  });
  writeText(dir, 'Cargo.toml', [
    '[workspace]',
    'members = ["crates/*"]',
    'resolver = "2"',
    '',
    '[workspace.metadata]',
    `name = "${workspaceName}"`,
    '',
  ].join('\n'));
  writeText(dir, 'Cargo.lock', [
    'version = 4',
    '',
    '[[package]]',
    `name = "${crateName}"`,
    'version = "0.1.0"',
    '',
  ].join('\n'));
  writeText(dir, `crates/${crateName}/Cargo.toml`, [
    '[package]',
    `name = "${crateName}"`,
    'version = "0.1.0"',
    'edition = "2021"',
    '',
  ].join('\n'));
  writeText(dir, `crates/${crateName}/src/lib.rs`, [
    'pub fn answer() -> u32 { 42 }',
    '',
    '#[test]',
    'fn answers() { assert_eq!(answer(), 42); }',
    '',
  ].join('\n'));

  return { crateName, dir, workspaceName };
};

const isAndroid = process.platform === 'android';

// Where the workspace package's `test` writes its lcov report
const lcovOf = ({ dir }: CargoWorkspace): string =>
  path.join(dir, 'dist', 'coverage', 'cargo', 'lcov.info');

// `gtb turbo run check` on the workspace package alone
const checkArgs = ({ dir, workspaceName }: CargoWorkspace): readonly string[] => [
  'turbo',
  '--cwd',
  dir,
  'run',
  'check',
  `--filter=${workspaceName}`,
  localCacheOnly,
  /*
   * Under GitHub Actions turbo groups each task's log and drops the task
   * prefix from its status line, which the assertions read.
   */
  '--log-order=stream',
];

/*
 * One at a time: the fixtures sit outside this repository, so its rust pin
 * doesn't reach them and cargo-llvm-cov adds llvm-tools-preview to the
 * machine's own rustup toolchain on first use. Concurrent tests then race
 * that one shared install, and every one but the first fails on rustup's
 * file conflict.
 */
describe('Cargo workspaces through turbo', () => {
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

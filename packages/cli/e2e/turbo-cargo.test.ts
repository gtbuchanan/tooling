import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
 * A monorepo holding a virtual Cargo workspace with one crate, beside an
 * ESLint package. gtb declares `lint` and `check` only for the leaves that
 * feed them, so the package is what puts clippy under `check`.
 */
const writeCargoWorkspace = (dir: string): CargoWorkspace => {
  const packageName = build.packageName();
  const crateName = `${build.packageName()}-crate`;
  const workspaceName = `${build.packageName()}-workspace`;
  const pkgPath = `packages/${packageName}`;
  writeText(dir, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  /*
   * turbo hashes every file it doesn't ignore, and the workspace package's
   * directory is the root, so an unignored target/ or .turbo/ would move
   * the hash with each run's own output.
   */
  writeText(dir, '.gitignore', '/.turbo\n/target\n');
  writeJson(dir, 'package.json', {
    devDependencies: { '@gtbuchanan/cli': build.semverRange() },
    name: build.packageName(),
    packageManager: 'npm@11.0.0',
    private: true,
    version: build.semverVersion(),
    workspaces: ['packages/*'],
  });
  // npm never ran in this nested workspace, so declare its package by hand
  writeJson(dir, 'package-lock.json', {
    lockfileVersion: 3,
    packages: {
      '': { workspaces: ['packages/*'] },
      [`node_modules/${packageName}`]: { link: true, resolved: pkgPath },
      [pkgPath]: { name: packageName, version: '0.0.0' },
    },
    requires: true,
  });
  writeJson(dir, `${pkgPath}/package.json`, { name: packageName, version: '0.0.0' });
  writeText(dir, `${pkgPath}/eslint.config.js`, 'export default [];\n');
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
  writeText(dir, `crates/${crateName}/src/lib.rs`, 'pub fn answer() -> u32 { 42 }\n');

  return { crateName, dir, workspaceName };
};

/* eslint-disable vitest/max-expects --
   Each step of a turbo run is its own observable outcome: the command
   succeeded, cargo ran, the cache behaved as configured */
describe.concurrent('Cargo workspaces through turbo', () => {
  it('caches check\'s Cargo tasks despite Cargo config outside the repo', async ({ expect }) => {
    using fixture = createProjectFixture({ packageName: '@gtbuchanan/cli' });
    const workspace = writeCargoWorkspace(path.join(fixture.projectDir, 'workspace'));
    /*
     * cargo reads config from every directory above the one it runs in, so
     * this stands in for a ~/.cargo/config.toml without touching the real
     * one. It changes nothing a build produces.
     */
    writeText(fixture.projectDir, '.cargo/config.toml', '[net]\ngit-fetch-with-cli = true\n');

    const sync = await fixture.run('gtb', ['sync', '-C', workspace.dir]);

    expect(sync).toMatchObject({ exitCode: 0 });

    const args = [
      'turbo',
      '--cwd',
      workspace.dir,
      'run',
      'check',
      `--filter=${workspace.workspaceName}`,
      localCacheOnly,
      /*
       * Under GitHub Actions turbo groups each task's log and drops the
       * task prefix from its status line, which the assertions read.
       */
      '--log-order=stream',
    ];
    const first = await fixture.run('gtb', args);

    expect(first).toMatchObject({ exitCode: 0 });
    expect(first.stdout).toContain(`${workspace.workspaceName}:lint: cache miss`);
    expect(first.stdout).toContain(`${workspace.workspaceName}:check: cache miss`);
    expect(first.stdout).toContain(`Checking ${workspace.crateName}`);
    expect(existsSync(path.join(workspace.dir, 'target'))).toBe(true);

    const second = await fixture.run('gtb', args);

    expect(second).toMatchObject({ exitCode: 0 });
    expect(second.stdout).toContain(`${workspace.workspaceName}:lint: cache hit`);
    expect(second.stdout).toContain(`${workspace.workspaceName}:check: cache hit`);
  });
});
/* eslint-enable vitest/max-expects */

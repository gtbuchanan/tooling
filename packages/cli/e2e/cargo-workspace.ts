import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';

const jsonIndent = 2;

// See turbo-generate.test.ts: keep each fixture's cache to its own directory
const localCacheOnly = '--cache=local:rw';

/**
 * Writes `content` to `name` under `dir`, creating its directories.
 */
export const writeText = (dir: string, name: string, content: string): void => {
  const filePath = path.join(dir, name);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
};

const writeJson = (dir: string, name: string, data: unknown): void => {
  writeText(dir, name, `${JSON.stringify(data, undefined, jsonIndent)}\n`);
};

/**
 * A Cargo workspace fixture: its directory, its one crate and the name
 * turbo gives the workspace package.
 */
export interface CargoWorkspace {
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
 * The virtual Cargo workspace and its one crate, beside whatever root
 * package the fixture gives them.
 */
const writeCargoFiles = (dir: string): CargoWorkspace => {
  const crateName = `${build.packageName()}-crate`;
  const workspaceName = `${build.packageName()}-workspace`;
  /*
   * turbo hashes every file it doesn't ignore, and the workspace package's
   * directory is the root, so an unignored target/, .turbo/ or dist/ (where
   * the coverage report lands) would move the hash with each run's own output.
   */
  writeText(dir, '.gitignore', '/.turbo\n/dist\n/target\n');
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

/**
 * A monorepo holding a virtual Cargo workspace with one crate, and an ESLint
 * package beside it where asked for.
 */
export const writeCargoWorkspace = (dir: string, hasEslintPackage: boolean): CargoWorkspace => {
  const lockedPackages = hasEslintPackage ? writeEslintPackage(dir) : {};
  writeText(dir, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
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

  return writeCargoFiles(dir);
};

/**
 * A single-package root that lints with ESLint, holding a virtual Cargo
 * workspace with one crate.
 */
export const writeLintedRootCargoWorkspace = (dir: string): CargoWorkspace => {
  writeJson(dir, 'package.json', {
    devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
    name: build.packageName(),
    packageManager: 'npm@11.0.0',
    private: true,
    version: build.semverVersion(),
  });
  writeJson(dir, 'package-lock.json', { lockfileVersion: 3, packages: { '': {} }, requires: true });
  writeText(dir, 'eslint.config.js', 'export default [];\n');

  return writeCargoFiles(dir);
};

/**
 * Whether the tests run on Termux, whose rust can't instrument tests.
 */
export const isAndroid = process.platform === 'android';

/**
 * Where the workspace package's `test` writes its lcov report.
 */
export const lcovOf = ({ dir }: CargoWorkspace): string =>
  path.join(dir, 'dist', 'coverage', 'cargo', 'lcov.info');

/**
 * `gtb turbo run check` on the workspace package alone.
 */
export const checkArgs = ({ dir, workspaceName }: CargoWorkspace): readonly string[] => [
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

interface DependentCrate {
  // How it depends on the fixture's crate, as a TOML inline table
  readonly dependency: string;
  // Lines its `[package]` table adds to the name, version and edition
  readonly packageLines: readonly string[];
}

/**
 * Adds a member crate depending on the fixture's crate, locked beside it, and
 * returns its name.
 */
export const addDependentCrate = (
  workspace: CargoWorkspace,
  { dependency, packageLines }: DependentCrate,
): string => {
  const name = `${build.packageName()}-dependent`;
  writeText(workspace.dir, `crates/${name}/Cargo.toml`, [
    '[package]',
    `name = "${name}"`,
    'version = "0.1.0"',
    'edition = "2021"',
    ...packageLines,
    '',
    '[dependencies]',
    `${workspace.crateName} = ${dependency}`,
    '',
  ].join('\n'));
  writeText(workspace.dir, `crates/${name}/src/lib.rs`, '');
  const lockfile = path.join(workspace.dir, 'Cargo.lock');
  writeFileSync(lockfile, [
    readFileSync(lockfile, 'utf8'),
    '[[package]]',
    `name = "${name}"`,
    'version = "0.1.0"',
    `dependencies = ["${workspace.crateName}"]`,
    '',
  ].join('\n'));

  return name;
};

/**
 * Whether the workspace package's `pack:cargo` left `crate`'s archive where
 * gtb puts it.
 */
export const hasArchive = ({ dir }: CargoWorkspace, crate: string): boolean =>
  existsSync(path.join(dir, 'dist', 'packages', 'cargo', `${crate}-0.1.0.crate`));

/**
 * The host's target, as rustc reports it.
 */
export const hostTarget = (): string =>
  /^host: (?<target>\S+)$/mv.exec(spawnSync('rustc', ['-vV'], { encoding: 'utf8' }).stdout)
    ?.groups?.['target'] ?? '';

/**
 * The environment for a run whose `cargo zigbuild` is a plain `cargo build`,
 * from a stub in `dir`: the e2e tests check the task graph and the archives,
 * which need no zig, and CI's runners have none.
 */
export const zigbuildStubEnv = (dir: string): Readonly<Record<string, string>> => {
  const stubDir = path.join(dir, 'zigbuild-stub');
  mkdirSync(stubDir, { recursive: true });
  const stub = path.join(stubDir, 'cargo-zigbuild');
  writeFileSync(stub, '#!/bin/sh\nshift\nexec cargo build "$@"\n', { mode: 0o755 });

  return { PATH: `${stubDir}${path.delimiter}${process.env['PATH'] ?? ''}` };
};

/**
 * Adds a member crate with one binary that ships binary archives for the
 * host's target holding `include` beside it, writing each included file,
 * and returns its name.
 * With `generated`, the archive also holds that file, which a second
 * binary the archive leaves out prints as `generated` and a newline.
 */
export const addBinaryCrate = (
  workspace: CargoWorkspace,
  include: readonly string[],
  generated?: string,
): string => {
  const name = `${build.packageName()}-tool`;
  const includeList = include.map(file => `"${file}"`).join(', ');
  const generateTable = generated === undefined
    ? []
    : [
        `bins = ["${name}"]`,
        '',
        '[[package.metadata.gtb.binaries.generate]]',
        `artifacts = ["${generated}"]`,
        `build = ["${name}-manifest"]`,
      ];
  writeText(workspace.dir, `crates/${name}/Cargo.toml`, [
    '[package]',
    `name = "${name}"`,
    'version = "0.1.0"',
    'edition = "2021"',
    'publish = false',
    '',
    '[package.metadata.gtb.binaries]',
    `include = [${includeList}]`,
    `targets = ["${hostTarget()}"]`,
    ...generateTable,
    '',
  ].join('\n'));
  writeText(workspace.dir, `crates/${name}/src/main.rs`, 'fn main() {}\n');
  if (generated !== undefined) {
    writeText(
      workspace.dir,
      `crates/${name}/src/bin/${name}-manifest.rs`,
      'fn main() {\n    println!("generated");\n}\n',
    );
  }
  for (const file of include) {
    writeText(workspace.dir, `crates/${name}/${file}`, `${file}\n`);
  }
  const lockfile = path.join(workspace.dir, 'Cargo.lock');
  writeFileSync(lockfile, [
    readFileSync(lockfile, 'utf8'),
    '[[package]]',
    `name = "${name}"`,
    'version = "0.1.0"',
    '',
  ].join('\n'));

  return name;
};

/**
 * The binary archives the workspace package's `pack:cargo:<target>` tasks
 * left where gtb puts them.
 */
export const binaryArchivesOf = ({ dir }: CargoWorkspace): readonly string[] => {
  const destination = path.join(dir, 'dist', 'packages', 'binaries');

  return existsSync(destination) ? readdirSync(destination) : [];
};

/**
 * `gtb turbo run pack` on the workspace package alone.
 */
export const packArgs = (workspace: CargoWorkspace): readonly string[] =>
  checkArgs(workspace).map(arg => (arg === 'check' ? 'pack' : arg));

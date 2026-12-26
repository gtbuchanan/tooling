import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { parse } from 'smol-toml';
import type { ExecResult, ExecuteOptions } from '#src/core/process.js';
import { createTempDir, writeJson } from '#test/helpers.js';
import { ok } from '#test/release/commands/fixtures.js';

/**
 * How a crate's manifest declares its dependency on another member.
 *
 * - `inherited`: `{ workspace = true }`, the requirement held by the root's
 *   `[workspace.dependencies]`.
 * - `inline`: an inline table beside the path.
 * - `table`: a `[dependencies.<name>]` table of its own.
 */
export type DependencyShape = 'inherited' | 'inline' | 'table';

/**
 * One member crate's dependency on another.
 */
export interface CrateDependency {
  /**
   * Whether it comes from a registry rather than being another member.
   */
  readonly isExternal?: true;
  readonly kind?: 'build' | 'dev';
  readonly name: string;
  /**
   * The key the manifest declares it under, where it renames the crate.
   */
  readonly rename?: string;
  /**
   * The version requirement as written, absent for a versionless path one.
   */
  readonly requirement?: string;
  readonly shape?: DependencyShape;
  /**
   * The `cfg` expression of the `[target]` table declaring it.
   */
  readonly target?: string;
}

/**
 * One member crate of the fixture's Cargo workspace.
 */
export interface CrateSpec {
  readonly dependencies?: readonly CrateDependency[];
  /**
   * The `[package]` fields, `version` aside, it takes from the root's
   * `[workspace.package]`.
   */
  readonly inheritedFields?: readonly string[];
  readonly inheritsLints?: true;
  readonly inheritsVersion?: boolean;
  /**
   * Whether its `[package]` table leaves `version` out, which cargo reads
   * as 0.0.0.
   */
  readonly omitsVersion?: boolean;
  /**
   * The member crate whose directory holds this one's, where it nests.
   */
  readonly parent?: string;
  readonly name: string;
  readonly publish?: false;
  readonly version?: string;
}

/**
 * Options for {@link createCrateWorkspace}.
 */
export interface CrateWorkspaceOptions {
  readonly config?: Readonly<Record<string, unknown>>;
  readonly crates: readonly CrateSpec[];
  /**
   * The name of an npm package to put beside the crates.
   */
  readonly npmPackage?: string;
  readonly workspace?: RootTables;
}

/**
 * Contents for the root's `[workspace.package]` and `[workspace.lints]`.
 */
export interface RootTables {
  /**
   * The lines of `[workspace.lints]`, such as `rust.unsafe_code = "forbid"`.
   */
  readonly lints?: readonly string[];
  /**
   * `[workspace.package]` field → its string value.
   */
  readonly package?: Readonly<Record<string, string>>;
}

/**
 * A pnpm workspace whose root also holds a Cargo workspace, and the cargo
 * calls its stub recorded.
 */
export interface CrateWorkspace {
  readonly cargoCalls: () => readonly (readonly string[])[];
  readonly execute: (
    command: string,
    args: readonly string[],
    options?: ExecuteOptions,
  ) => Promise<ExecResult>;
  readonly root: string;
}

const defaultVersion = '0.1.0';

// A crate's directory below `crates/`, under its parent's where it nests
const relativeDirOf = ({ name, parent }: CrateSpec): string =>
  (parent === undefined ? name : `${parent}/${name}`);

const tableOf = ({ kind, target }: CrateDependency): string => {
  const table = kind === undefined ? 'dependencies' : `${kind}-dependencies`;

  return target === undefined ? table : `target.'${target}'.${table}`;
};

const keyOf = (dependency: CrateDependency): string => dependency.rename ?? dependency.name;

const inlineFields = (dependency: CrateDependency, pathTo: string): string => [
  ...(dependency.rename === undefined ? [] : [`package = "${dependency.name}"`]),
  ...(dependency.isExternal === true ? [] : [`path = "${pathTo}"`]),
  ...(dependency.requirement === undefined ? [] : [`version = "${dependency.requirement}"`]),
].join(', ');

const dependencyLines = (dependency: CrateDependency): string => {
  const key = keyOf(dependency);
  if (dependency.shape === 'inherited') {
    return `[${tableOf(dependency)}]\n${key} = { workspace = true }\n`;
  }
  const relative = `../${dependency.name}`;
  if (dependency.shape === 'table') {
    const version = dependency.requirement === undefined
      ? ''
      : `version = "${dependency.requirement}"\n`;

    return `[${tableOf(dependency)}.${key}]\npath = "${relative}"\n${version}`;
  }

  return `[${tableOf(dependency)}]\n${key} = { ${inlineFields(dependency, relative)} }\n`;
};

const versionLines = (crate: CrateSpec): readonly string[] => {
  if (crate.omitsVersion === true) {
    return [];
  }

  return [crate.inheritsVersion === true
    ? 'version.workspace = true'
    : `version = "${crate.version ?? defaultVersion}"`];
};

const crateManifest = (crate: CrateSpec): string => [
  '[package]',
  `name = "${crate.name}"`,
  ...versionLines(crate),
  'edition = "2024"',
  ...(crate.publish === false ? ['publish = false'] : []),
  ...(crate.inheritedFields ?? []).map(field => `${field}.workspace = true`),
  '',
  ...(crate.inheritsLints === true ? ['[lints]', 'workspace = true', ''] : []),
  ...(crate.dependencies ?? []).map(dependencyLines),
].join('\n');

const inheritedOf = (crates: readonly CrateSpec[]): readonly CrateDependency[] =>
  crates.flatMap(({ dependencies = [] }) =>
    dependencies.filter(({ shape }) => shape === 'inherited'));

/**
 * The root `Cargo.toml` of a Cargo workspace of `crates`, whose
 * `[workspace.dependencies]` holds every entry they inherit.
 */
export const rootManifest = (crates: readonly CrateSpec[], tables: RootTables = {}): string => {
  const inherited = inheritedOf(crates).map(dependency =>
    `${keyOf(dependency)} = { ${inlineFields(dependency, `crates/${dependency.name}`)} }`);
  const fields = Object.entries({
    ...(crates.some(({ inheritsVersion }) => inheritsVersion === true) &&
      { version: defaultVersion }),
    ...tables.package,
  }).map(([field, value]) => `${field} = "${value}"`);

  return [
    '[workspace]',
    `members = [${crates.map(crate => `"crates/${relativeDirOf(crate)}"`).join(', ')}]`,
    'resolver = "3"',
    '',
    ...(fields.length === 0 ? [] : ['[workspace.package]', ...fields, '']),
    ...(inherited.length === 0 ? [] : ['[workspace.dependencies]', ...new Set(inherited), '']),
    ...(tables.lints === undefined ? [] : ['[workspace.lints]', ...tables.lints, '']),
  ].join('\n');
};

// cargo reports a bare requirement with its implied caret, and a versionless one as `*`
const reportedRequirement = (requirement: string | undefined): string => {
  if (requirement === undefined) {
    return '*';
  }

  return /^[<=>^~]/v.test(requirement) ? requirement : `^${requirement}`;
};

/* eslint-disable unicorn/no-null --
   cargo metadata reports an absent kind, rename and publish restriction as null */
const metadataOf = (root: string, crates: readonly CrateSpec[]): string => {
  const idOf = (crate: CrateSpec): string =>
    `path+file://${root}/crates/${relativeDirOf(crate)}#${crate.version ?? defaultVersion}`;

  return JSON.stringify({
    packages: crates.map(crate => ({
      dependencies: (crate.dependencies ?? []).map(dependency => ({
        kind: dependency.kind ?? null,
        name: dependency.name,
        ...(dependency.isExternal !== true && { path: path.join(root, 'crates', dependency.name) }),
        rename: dependency.rename ?? null,
        req: reportedRequirement(dependency.requirement),
      })),
      id: idOf(crate),
      manifest_path: path.join(root, 'crates', relativeDirOf(crate), 'Cargo.toml'),
      name: crate.name,
      publish: crate.publish === false ? [] : null,
      targets: [],
      version: crate.omitsVersion === true ? '0.0.0' : crate.version ?? defaultVersion,
    })),
    target_directory: path.join(root, 'target'),
    workspace_members: crates.map(idOf),
    workspace_root: root,
  });
};
/* eslint-enable unicorn/no-null */

const writeNpmSide = (root: string, options: CrateWorkspaceOptions): void => {
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  writeJson(root, 'package.json', { name: build.packageName(), private: true, version: '0.0.0' });
  if (options.npmPackage !== undefined) {
    const pkgDir = path.join(root, 'packages', options.npmPackage);
    mkdirSync(pkgDir, { recursive: true });
    writeJson(pkgDir, 'package.json', { name: options.npmPackage, version: '1.0.0' });
  }
  mkdirSync(path.join(root, '.changeset'), { recursive: true });
  writeJson(path.join(root, '.changeset'), 'config.json', {
    changelog: false,
    ...options.config,
  });
};

const writeCargoSide = (root: string, options: CrateWorkspaceOptions): void => {
  const { crates } = options;
  writeFileSync(path.join(root, 'Cargo.toml'), rootManifest(crates, options.workspace));
  writeFileSync(path.join(root, 'Cargo.lock'), 'version = 4\n');
  for (const crate of crates) {
    const dir = path.join(root, 'crates', relativeDirOf(crate));
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'Cargo.toml'), crateManifest(crate));
  }
};

/**
 * A pnpm workspace whose root holds a Cargo workspace of `crates`, each at
 * 0.1.0 unless it names a version, with an `execute` answering `cargo
 * metadata` as cargo would for it and every other cargo command with success.
 */
export const createCrateWorkspace = (options: CrateWorkspaceOptions): CrateWorkspace => {
  const root = createTempDir();
  writeNpmSide(root, options);
  writeCargoSide(root, options);
  const calls: (readonly string[])[] = [];
  const metadata = metadataOf(root, options.crates);

  return {
    cargoCalls: () => calls,
    execute: (command, args) => {
      if (command !== 'cargo') {
        throw new Error(`unexpected command: ${command}`);
      }
      calls.push(args);

      return Promise.resolve(ok(args[0] === 'metadata' ? metadata : ''));
    },
    root,
  };
};

/**
 * The directory of the named member crate.
 */
export const crateDir = (root: string, name: string, parent?: string): string =>
  path.join(root, 'crates', relativeDirOf({ name, ...(parent !== undefined && { parent }) }));

/**
 * The parsed `Cargo.toml` of the named member crate, or of the workspace's
 * root where no crate is named.
 */
export const readManifest = (root: string, name?: string): Record<string, unknown> => {
  const dir = name === undefined ? root : crateDir(root, name);

  return parse(readFileSync(path.join(dir, 'Cargo.toml'), 'utf8'));
};

/**
 * The pending changeset `fix`, releasing each package at its bump type.
 */
export const writeChangeset = (
  root: string,
  releases: Readonly<Record<string, string>>,
): void => {
  const frontmatter = Object.entries(releases).map(([name, type]) => `'${name}': ${type}`);
  writeFileSync(
    path.join(root, '.changeset', 'fix.md'),
    `---\n${frontmatter.join('\n')}\n---\n\nFix a thing\n`,
  );
};

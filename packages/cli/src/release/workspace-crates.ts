import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Package, Packages } from '@manypkg/get-packages';
import * as v from 'valibot';
import type { Execute } from '#src/core/process.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { readCargoManifest } from '#src/toolchains/rust/manifest.js';

/**
 * Which `package.json` field a crate's dependency kind maps to: changesets
 * releases a dependent over `dependencies` and only updates the range of a
 * `devDependencies` entry, the way cargo publishes a dev-dependency nowhere.
 */
export type DependencyField = 'dependencies' | 'devDependencies';

/**
 * One member crate's dependency on another, by path and with a version.
 */
export interface InternalDependency {
  readonly field: DependencyField;
  /**
   * Whether the crate declares it `{ workspace = true }`, so its requirement
   * is the root's `[workspace.dependencies]` entry.
   */
  readonly isInherited: boolean;
  /**
   * The key the crate's manifest declares it under, which differs from the
   * name where the crate renames it.
   */
  readonly key: string;
  readonly name: string;
  /**
   * The requirement as cargo reports it, which npm reads the same way.
   */
  readonly range: string;
}

/**
 * What a member crate takes from the root's `[workspace]` tables, each of
 * which cargo writes into the manifest it publishes for the crate.
 *
 * - `dependency`: a `{ workspace = true }` entry outside `[dev-dependencies]`,
 *   from `[workspace.dependencies]`.
 * - `lints`: `lints.workspace = true`, the whole of `[workspace.lints]`.
 * - `package`: a `<field>.workspace = true` in `[package]`, from
 *   `[workspace.package]`.
 */
export type InheritedEntry =
  | { readonly kind: 'dependency'; readonly name: string }
  | { readonly kind: 'lints' }
  | { readonly field: string; readonly kind: 'package' };

/**
 * Why gtb can't release a crate, should a release plan move it.
 */
export interface ReleaseRefusal {
  /**
   * The crate whose release is refused.
   */
  readonly crate: string;
  readonly reason: string;
}

/**
 * A member crate of the root Cargo workspace, as changesets sees it.
 */
export interface WorkspaceCrate {
  /**
   * Its dependencies on other members, less those {@link refusals} names.
   */
  readonly dependencies: readonly InternalDependency[];
  /**
   * What it takes from the root's `[workspace]` tables, a dependency
   * whether it is a member or comes from a registry.
   */
  readonly inherited: readonly InheritedEntry[];
  readonly package: Package;
  /**
   * The releases it keeps gtb from making: its own, where gtb can't bump
   * its version, and a member's it requires in a form changesets can't
   * track. Refused only when a release would make them, so a crate gtb
   * can't version doesn't block a release that leaves it alone.
   */
  readonly refusals: readonly ReleaseRefusal[];
}

const StringsSchema = v.array(v.string());

const DependencySchema = v.looseObject({
  kind: v.nullable(v.string()),
  name: v.string(),
  path: v.optional(v.string()),
  rename: v.nullable(v.string()),
  req: v.string(),
});

const PackageSchema = v.looseObject({
  dependencies: v.array(DependencySchema),
  id: v.string(),
  manifest_path: v.string(),
  name: v.string(),
  publish: v.nullable(StringsSchema),
  version: v.string(),
});

const MetadataSchema = v.looseObject({
  packages: v.array(PackageSchema),
  workspace_members: StringsSchema,
});

type MetadataPackage = v.InferOutput<typeof PackageSchema>;

type MetadataDependency = v.InferOutput<typeof DependencySchema>;

// A string where the crate declares its own; absent, or a `{ workspace = true }` table, where not
const PackageVersionSchema = v.looseObject({ version: v.optional(v.unknown()) });

const ManifestVersionSchema = v.looseObject({ package: PackageVersionSchema });

const TableSchema = v.record(v.string(), v.unknown());

const DependencyTablesSchema = v.looseObject({
  'build-dependencies': v.optional(TableSchema),
  'dependencies': v.optional(TableSchema),
  'dev-dependencies': v.optional(TableSchema),
  'target': v.optional(TableSchema),
});

const InheritedSchema = v.looseObject({ workspace: v.literal(true) });

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const readMembers = async (rootDir: string, execute: Execute): Promise<MetadataPackage[]> => {
  const { exitCode, stderr, stdout } = await execute(
    'cargo',
    ['metadata', '--no-deps', '--format-version', '1', '--locked'],
    { cwd: rootDir },
  );
  if (exitCode !== 0) {
    throw new Error(`cargo metadata failed: ${stderr}`);
  }

  const result = v.safeParse(MetadataSchema, parseJson(stdout));
  if (!result.success) {
    throw new Error('cargo metadata printed output gtb cannot read');
  }

  const members = new Set(result.output.workspace_members);

  return result.output.packages.filter(({ id }) => members.has(id));
};

const singleComparatorPattern = /^[=^~][^\s,]+$/v;

/*
 * cargo reports a bare requirement with its implied caret, so one caret,
 * tilde or exact comparator covers every requirement npm reads the same way,
 * which changesets needs to tell whether a release leaves it.
 */
const isExpressible = ({ req }: MetadataDependency): boolean =>
  singleComparatorPattern.test(req);

const requirementRefusal = (crate: string, { name, req }: MetadataDependency): ReleaseRefusal =>
  ({
    crate: name,
    reason: `${crate} requires ${name} as "${req}", which changesets cannot version — ` +
      'use a caret, tilde or exact requirement',
  });

const versionRefusal = (name: string, manifest: unknown): ReleaseRefusal | undefined => {
  const result = v.safeParse(ManifestVersionSchema, manifest);
  const version = result.success ? result.output.package.version : undefined;
  if (typeof version === 'string') {
    return undefined;
  }

  return {
    crate: name,
    reason: version === undefined
      ? `${name} declares no version, which gtb version cannot bump`
      : `${name} takes its version from the workspace (version.workspace = true), ` +
        'which gtb version cannot bump',
  };
};

const everyKind = ['build-dependencies', 'dependencies', 'dev-dependencies'] as const;

// A dev-dependency builds only the crate's own tests and examples
const runtimeKinds = ['build-dependencies', 'dependencies'] as const;

type DependencyKind = (typeof everyKind)[number];

// A crate's dependency tables of `kinds`, its `[target.<cfg>]` ones included
const dependencyTablesOf = (
  manifest: unknown,
  kinds: readonly DependencyKind[],
): readonly Record<string, unknown>[] => {
  const result = v.safeParse(DependencyTablesSchema, manifest);
  if (!result.success) {
    return [];
  }

  return [
    ...kinds.map(kind => result.output[kind]).filter(table => table !== undefined),
    ...Object.values(result.output.target ?? {})
      .flatMap(table => dependencyTablesOf(table, kinds)),
  ];
};

const isInheritedIn = (manifest: unknown, key: string): boolean =>
  dependencyTablesOf(manifest, everyKind).some(table => v.is(InheritedSchema, table[key]));

const inheritedKeysOf = (table: Record<string, unknown>): readonly string[] =>
  Object.entries(table)
    .filter(([, entry]) => v.is(InheritedSchema, entry))
    .map(([key]) => key);

const InheritingTablesSchema = v.looseObject({
  lints: v.optional(v.unknown()),
  package: v.optional(TableSchema),
});

/*
 * `version.workspace = true` stays out: gtb version refuses to bump it, so a
 * changeset demanded for it would release nothing.
 */
const inheritedFieldsOf = (manifest: unknown): readonly InheritedEntry[] => {
  const result = v.safeParse(InheritingTablesSchema, manifest);
  if (!result.success) {
    return [];
  }

  return [
    ...inheritedKeysOf(result.output.package ?? {})
      .filter(field => field !== 'version')
      .map(field => ({ field, kind: 'package' }) as const),
    ...(v.is(InheritedSchema, result.output.lints) ? [{ kind: 'lints' } as const] : []),
  ];
};

const inheritedDependenciesOf = (manifest: unknown): readonly InheritedEntry[] => [
  ...new Set(dependencyTablesOf(manifest, runtimeKinds).flatMap(inheritedKeysOf)),
].map(name => ({ kind: 'dependency', name }));

const inheritedOf = (manifest: unknown): readonly InheritedEntry[] =>
  [...inheritedDependenciesOf(manifest), ...inheritedFieldsOf(manifest)];

// A path dependency without a version, reported as `*`, never reaches a registry
const isInternal = (dependency: MetadataDependency, memberNames: ReadonlySet<string>): boolean =>
  dependency.path !== undefined && memberNames.has(dependency.name) && dependency.req !== '*';

const internalDependencies = (
  internal: readonly MetadataDependency[],
  manifest: unknown,
): InternalDependency[] =>
  internal
    .filter(isExpressible)
    .map((dependency) => {
      const key = dependency.rename ?? dependency.name;

      return {
        field: dependency.kind === 'dev' ? 'devDependencies' : 'dependencies',
        isInherited: isInheritedIn(manifest, key),
        key,
        name: dependency.name,
        range: dependency.req,
      };
    });

const rangesOf = (
  dependencies: readonly InternalDependency[],
  field: DependencyField,
): Record<string, string> | undefined => {
  const entries = dependencies.filter(dependency => dependency.field === field);

  return entries.length === 0
    ? undefined
    : Object.fromEntries(entries.map(({ name, range }) => [name, range]));
};

const packageJsonOf = (
  member: MetadataPackage,
  dependencies: readonly InternalDependency[],
): Package['packageJson'] => {
  const runtime = rangesOf(dependencies, 'dependencies');
  const development = rangesOf(dependencies, 'devDependencies');

  return {
    ...(runtime !== undefined && { dependencies: runtime }),
    ...(development !== undefined && { devDependencies: development }),
    name: member.name,
    // cargo reports `publish = false` as an empty list
    ...(member.publish?.length === 0 && { private: true }),
    version: member.version,
  };
};

const crateOf = (
  rootDir: string,
  member: MetadataPackage,
  memberNames: ReadonlySet<string>,
): WorkspaceCrate => {
  const dir = path.dirname(member.manifest_path);
  const manifest = readCargoManifest(dir);
  const internal = member.dependencies.filter(dependency => isInternal(dependency, memberNames));
  const dependencies = internalDependencies(internal, manifest);
  const ownRefusal = versionRefusal(member.name, manifest);

  return {
    dependencies,
    inherited: inheritedOf(manifest),
    package: {
      dir,
      packageJson: packageJsonOf(member, dependencies),
      relativeDir: path.relative(rootDir, dir),
    },
    refusals: [
      ...(ownRefusal === undefined ? [] : [ownRefusal]),
      ...internal
        .filter(dependency => !isExpressible(dependency))
        .map(dependency => requirementRefusal(member.name, dependency)),
    ],
  };
};

const isCargoWorkspace = (rootDir: string): boolean =>
  cargoWorkspace.detect({
    dir: rootDir,
    directories: [],
    files: readdirSync(rootDir),
    manifest: {},
  });

/**
 * The member crates of the Cargo workspace at `rootDir`, each as a changesets
 * package: named and versioned as its `Cargo.toml` is, private where it
 * declares `publish = false`, and depending on the members it takes by path
 * and version. None where the root holds no Cargo workspace, so a repository
 * without one never needs cargo. Throws where a crate shares a name with one
 * of `packages`, since changesets keys every release by name alone.
 */
export const readWorkspaceCrates = async (
  rootDir: string,
  packages: Packages,
  execute: Execute,
): Promise<readonly WorkspaceCrate[]> => {
  if (!isCargoWorkspace(rootDir)) {
    return [];
  }

  const members = await readMembers(rootDir, execute);
  const memberNames = new Set(members.map(({ name }) => name));
  const npmNames = new Set([packages.rootPackage, ...packages.packages]
    .map(pkg => pkg?.packageJson.name));
  const collision = members.find(({ name }) => npmNames.has(name));
  if (collision !== undefined) {
    throw new Error(`the crate ${collision.name} shares its name with an npm package, ` +
      'and changesets releases by name alone');
  }

  return members.map(member => crateOf(rootDir, member, memberNames));
};

/**
 * Throws, naming every reason, where `releases` moves a crate gtb can't
 * release. Called before changesets writes anything, so a refused release
 * leaves the workspace as it was.
 */
export const assertCratesReleasable = (
  crates: readonly WorkspaceCrate[],
  releases: readonly { readonly name: string; readonly type: string }[],
): void => {
  const released = new Set(releases.filter(({ type }) => type !== 'none').map(({ name }) => name));
  const reasons = crates
    .flatMap(({ refusals }) => refusals)
    .filter(({ crate }) => released.has(crate))
    .map(({ reason }) => reason);
  if (reasons.length > 0) {
    throw new Error(`gtb version cannot release this plan:\n- ${reasons.join('\n- ')}`);
  }
};

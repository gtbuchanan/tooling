import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Package } from '@manypkg/get-packages';
import * as v from 'valibot';
import type { Execute } from '#src/core/process.js';
import type { DependencyField, WorkspaceCrate } from '#src/release/workspace-crates.js';
import {
  type DependencyTables,
  setDependencyRequirements,
  setPackageVersion,
} from '#src/toolchains/rust/cargo-toml.js';
import { cargoManifestFile } from '#src/toolchains/rust/manifest.js';

const changelogFile = 'CHANGELOG.md';

const manifestOf = (dir: string): string => path.join(dir, cargoManifestFile);

const readText = (file: string): string => readFileSync(file, 'utf8');

const messageOf = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error));

// Names the manifest an edit failed in, since the patcher reports only what it found there
const editing = <T>(owner: string, file: string, edit: () => T): T => {
  try {
    return edit();
  } catch (error) {
    throw new Error(`${owner}'s ${path.basename(file)}: ${messageOf(error)}`, { cause: error });
  }
};

// The bare version a range names; changesets writes its operator first and Cargo keeps its own
const versionOfRange = (range: string): string => range.replace(/^[<=>~^]+/v, '');

/**
 * One crate staged for the release, beside the changesets package whose
 * `dir` is the staged copy.
 */
export interface StagedCrate {
  readonly crate: WorkspaceCrate;
  readonly package: Package;
}

/**
 * The crates staged for the release, and how to clean them up.
 */
export interface StagedCrates extends Disposable {
  readonly crates: readonly StagedCrate[];
}

const stageCrate = (crate: WorkspaceCrate): StagedCrate => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gtb-crate-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(crate.package.packageJson));
  const changelog = path.join(crate.package.dir, changelogFile);
  if (existsSync(changelog)) {
    copyFileSync(changelog, path.join(dir, changelogFile));
  }

  return { crate, package: { ...crate.package, dir } };
};

/**
 * Stages each crate as a `package.json` and a copy of its changelog in a
 * directory of its own outside the repository, where changesets can version
 * it as it does an npm package. Nothing lands beside a crate, so a run that
 * stops part way leaves the repository as it was.
 */
export const stageCrates = (crates: readonly WorkspaceCrate[]): StagedCrates => {
  const staged = crates.map(stageCrate);

  return {
    [Symbol.dispose]: () => {
      for (const { package: { dir } } of staged) {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    crates: staged,
  };
};

type RangeLookup = (name: string, field: DependencyField) => string | undefined;

// The requirement each moved dependency's key now holds, by whether the root declares it
const requirementsOf = (
  crate: WorkspaceCrate,
  isInherited: boolean,
  rangeOf: RangeLookup,
): ReadonlyMap<string, string> => new Map(crate.dependencies
  .filter(dependency => dependency.isInherited === isInherited)
  .flatMap(({ field, key, name, range }) => {
    const moved = rangeOf(name, field);

    return moved === undefined || moved === range ? [] : [[key, versionOfRange(moved)] as const];
  }));

const RangesSchema = v.optional(v.record(v.string(), v.string()));

const StagedSchema = v.looseObject({
  dependencies: RangesSchema,
  devDependencies: RangesSchema,
  version: v.string(),
});

type Staged = v.InferOutput<typeof StagedSchema>;

const readStaged = (dir: string): Staged => {
  const json: unknown = JSON.parse(readText(path.join(dir, 'package.json')));

  return v.parse(StagedSchema, json);
};

interface ManifestEdit {
  readonly dependencies: ReadonlyMap<string, string>;
  readonly file: string;
  readonly owner: string;
  readonly tables: DependencyTables;
  readonly version?: string;
}

const applyEdit = ({ dependencies, file, owner, tables, version }: ManifestEdit): void => {
  if (version === undefined && dependencies.size === 0) {
    return;
  }

  const text = readText(file);
  const edited = editing(owner, file, () => {
    const versioned = version === undefined ? text : setPackageVersion(text, version);

    return dependencies.size === 0
      ? versioned
      : setDependencyRequirements(versioned, dependencies, tables);
  });
  writeFileSync(file, edited);
};

interface WrittenCrate {
  readonly inherited: ReadonlyMap<string, string>;
  readonly isReleased: boolean;
}

const writeBackCrate = ({ crate, package: { dir } }: StagedCrate): WrittenCrate => {
  const staged = readStaged(dir);
  const rangeOf: RangeLookup = (name, field) => staged[field]?.[name];
  const { name, version } = crate.package.packageJson;
  const isReleased = staged.version !== version;
  applyEdit({
    dependencies: requirementsOf(crate, false, rangeOf),
    file: manifestOf(crate.package.dir),
    owner: name,
    tables: 'member',
    ...(isReleased && { version: staged.version }),
  });
  const changelog = path.join(dir, changelogFile);
  if (existsSync(changelog)) {
    copyFileSync(changelog, path.join(crate.package.dir, changelogFile));
  }

  return { inherited: requirementsOf(crate, true, rangeOf), isReleased };
};

/**
 * Writes what changesets staged for each crate back into the workspace: its
 * new version and the requirements on members it moved into each
 * `Cargo.toml`, an inherited requirement into the root's, and its changelog.
 * Returns the names of the crates released.
 */
export const writeBackCrates = (rootDir: string, staged: StagedCrates): readonly string[] => {
  const written = staged.crates.map(writeBackCrate);
  applyEdit({
    dependencies: new Map(written.flatMap(({ inherited }) => [...inherited])),
    file: manifestOf(rootDir),
    owner: 'the workspace',
    tables: 'workspace',
  });

  return staged.crates
    .filter((_crate, index) => written[index]?.isReleased === true)
    .map(({ crate }) => crate.package.packageJson.name);
};

/**
 * Refreshes `Cargo.lock` after a release moved crate versions, which would
 * otherwise fail every `--locked` cargo run. `--workspace` updates only the
 * members' own entries, so no third-party dependency moves. cargo still reads
 * the registry index for those dependencies, which a fresh CD runner hasn't
 * cached, so the update can't be `--offline`. A workspace without a lockfile
 * is left without one.
 */
export const updateCargoLock = async (rootDir: string, execute: Execute): Promise<void> => {
  if (!existsSync(path.join(rootDir, 'Cargo.lock'))) {
    return;
  }

  const { exitCode, stderr } = await execute(
    'cargo',
    ['update', '--workspace'],
    { cwd: rootDir },
  );
  if (exitCode !== 0) {
    throw new Error(`cargo update failed: ${stderr}`);
  }
};

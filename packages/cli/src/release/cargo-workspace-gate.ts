import { parse } from 'smol-toml';
import * as v from 'valibot';
import { localeComparer } from '#src/core/sort.js';
import { parseChangesetPackages } from '#src/release/catalog-gate.js';
import type { InheritedEntry } from '#src/release/workspace-crates.js';

/*
 * The Cargo counterpart of the catalog gate. A crate can take dependencies,
 * `[package]` fields and its lints from the root `Cargo.toml`'s
 * `[workspace]` tables, which belong to no crate, so editing one changes no
 * crate's files and `changeset status` sees nothing. cargo still writes what
 * the crate inherits into the manifest it publishes, so the published crate
 * changes with no release behind it.
 *
 * `Cargo.lock` stays out for the reason `pnpm-lock.yaml` does: an update
 * within the declared requirement touches only the lockfile, and counting it
 * would demand a release for every routine update.
 */

/**
 * An inheritable entry of the root's `[workspace]` tables and its value.
 */
export interface WorkspaceEntry {
  readonly entry: InheritedEntry;
  /**
   * The value in a canonical form, so two revisions declaring the same
   * thing compare equal however each one writes it.
   */
  readonly value: string;
}

/**
 * {@link entryId} → the entry it names.
 */
export type WorkspaceEntryMap = ReadonlyMap<string, WorkspaceEntry>;

/**
 * A key naming `entry` alone, to match an inherited entry to the one the
 * root declares.
 */
export const entryId = (entry: InheritedEntry): string => {
  switch (entry.kind) {
    case 'dependency': {
      return `dependency ${entry.name}`;
    }
    case 'lints': {
      return 'lints';
    }
    case 'package': {
      return `package ${entry.field}`;
    }
  }
};

const TableSchema = v.record(v.string(), v.unknown());

const WorkspaceTableSchema = v.looseObject({
  dependencies: v.optional(TableSchema),
  lints: v.optional(TableSchema),
  package: v.optional(TableSchema),
});

const RootManifestSchema = v.looseObject({ workspace: v.optional(WorkspaceTableSchema) });

const VersionOnlySchema = v.strictObject({ version: v.string() });

const sortedValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortedValue);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value)
      .toSorted(([left], [right]) => localeComparer(left, right))
      .map(([key, entry]) => [key, sortedValue(entry)]));
  }

  return value;
};

const canonicalValue = (value: unknown): string => JSON.stringify(sortedValue(value));

/*
 * `dep = "1"` is cargo's shorthand for `dep = { version = "1" }`, so both
 * read as the bare requirement, which is also how a finding shows the entry.
 */
const canonicalDependency = (entry: unknown): string => {
  if (typeof entry === 'string') {
    return entry;
  }
  const versionOnly = v.safeParse(VersionOnlySchema, entry);

  return versionOnly.success ? versionOnly.output.version : canonicalValue(entry);
};

const keyed = (entry: InheritedEntry, value: string): [string, WorkspaceEntry] =>
  [entryId(entry), { entry, value }];

/**
 * Reads the inheritable entries of a root `Cargo.toml` source's
 * `[workspace.dependencies]`, `[workspace.package]` and `[workspace.lints]`,
 * `''` reading as none. The lints are one entry, since a crate inherits all
 * of them or none.
 */
export const parseWorkspaceEntries = (source: string): WorkspaceEntryMap => {
  const { dependencies = {}, lints, package: fields = {} } =
    v.parse(RootManifestSchema, parse(source)).workspace ?? {};

  return new Map([
    ...Object.entries(dependencies).map(([name, entry]) =>
      keyed({ kind: 'dependency', name }, canonicalDependency(entry))),
    ...Object.entries(fields).map(([field, value]) =>
      keyed({ field, kind: 'package' }, canonicalValue(value))),
    ...(lints === undefined ? [] : [keyed({ kind: 'lints' }, canonicalValue(lints))]),
  ]);
};

/**
 * An inheritable entry added or changed between two revisions. `from` is
 * `undefined` for a newly added one.
 */
export interface WorkspaceEntryChange {
  readonly entry: InheritedEntry;
  readonly from: string | undefined;
  readonly id: string;
  readonly to: string;
}

/**
 * Reports every entry added or changed between two revisions. A removal is
 * not reported: a crate still inheriting the entry fails to build, and one
 * that stopped inheriting it changed its own manifest, which
 * `changeset status` already counts.
 */
export const diffWorkspaceEntries = (
  base: WorkspaceEntryMap,
  head: WorkspaceEntryMap,
): readonly WorkspaceEntryChange[] =>
  head.entries()
    .filter(([id, { value }]) => base.get(id)?.value !== value)
    .map(([id, { entry, value }]) => ({ entry, from: base.get(id)?.value, id, to: value }))
    .toArray()
    .toSorted((left, right) => localeComparer(left.id, right.id));

/**
 * The subset of a member crate this gate reads.
 */
export interface CrateConsumer {
  readonly inherited: readonly InheritedEntry[];
  readonly isPublished: boolean;
  readonly name: string;
}

/**
 * Everything {@link checkWorkspaceInheritanceGate} needs, already read from
 * disk and git.
 */
export interface CheckWorkspaceInheritanceGateInputs {
  /**
   * The root `Cargo.toml` as of HEAD's merge base with the base ref, or `''`
   * when that commit predates the file.
   */
  readonly baseManifest: string;
  /**
   * Raw contents of every pending changeset.
   */
  readonly changesetSources: readonly string[];
  readonly crates: readonly CrateConsumer[];
  readonly headManifest: string;
  readonly ignored: ReadonlySet<string>;
}

const describeEntry = (entry: InheritedEntry): string => {
  switch (entry.kind) {
    case 'dependency': {
      return `workspace dependency '${entry.name}'`;
    }
    case 'lints': {
      return '[workspace.lints]';
    }
    case 'package': {
      return `workspace package field '${entry.field}'`;
    }
  }
};

const formatFinding = (change: WorkspaceEntryChange, crate: string): string => {
  const transition = change.from === undefined
    ? `was added as ${change.to}`
    : `changed ${change.from} → ${change.to}`;

  return `Cargo.toml: ${describeEntry(change.entry)} ${transition} — '${crate}' ` +
    'inherits it but no changeset covers that crate';
};

/**
 * Reports one drift line per published crate that inherits an added or
 * changed entry of the root's `[workspace]` tables with no changeset
 * releasing it. An empty result means no drift.
 */
export const checkWorkspaceInheritanceGate = (
  inputs: CheckWorkspaceInheritanceGateInputs,
): readonly string[] => {
  const changes = diffWorkspaceEntries(
    parseWorkspaceEntries(inputs.baseManifest),
    parseWorkspaceEntries(inputs.headManifest),
  );
  if (changes.length === 0) {
    return [];
  }
  const covered = new Set(inputs.changesetSources.flatMap(parseChangesetPackages));
  const uncovered = inputs.crates
    .filter(crate => crate.isPublished)
    .filter(crate => !inputs.ignored.has(crate.name))
    .filter(crate => !covered.has(crate.name));

  return changes.flatMap(change =>
    uncovered
      .filter(crate => crate.inherited.some(entry => entryId(entry) === change.id))
      .map(crate => formatFinding(change, crate.name)));
};

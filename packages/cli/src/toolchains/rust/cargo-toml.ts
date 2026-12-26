import { type AST, parseTOML } from 'toml-eslint-parser';

/*
 * Edits to a Cargo.toml that replace one string value's source text and
 * leave every other byte as it was, which a TOML serializer doesn't: it drops
 * comments and reorders keys. The parser gives each value's source range.
 */

/**
 * Which dependency tables an edit reaches: a member crate's own, under
 * `[dependencies]`, `[dev-dependencies]`, `[build-dependencies]` and their
 * `[target.<cfg>]` variants, or the root's `[workspace.dependencies]`.
 */
export type DependencyTables = 'member' | 'workspace';

/**
 * A string value in a manifest: the full key path naming it, however the
 * source spells that path, and where its source text sits.
 */
interface StringEntry {
  readonly path: readonly string[];
  readonly range: readonly [number, number];
  readonly value: string;
}

const keyNames = ({ keys }: AST.TOMLKey): readonly string[] =>
  keys.map(key => (key.type === 'TOMLBare' ? key.name : key.value));

// A string is one entry and an inline table holds more; arrays hold none edited here
const valueEntries = (
  path: readonly string[],
  value: AST.TOMLContentNode,
): readonly StringEntry[] => {
  if (value.type === 'TOMLInlineTable') {
    return entriesOf(path, value.body);
  }

  return value.type === 'TOMLValue' && value.kind === 'string'
    ? [{ path, range: value.range, value: value.value }]
    : [];
};

// Every string value under `prefix`, named by its full key path
const entriesOf = (
  prefix: readonly string[],
  keyValues: readonly AST.TOMLKeyValue[],
): readonly StringEntry[] =>
  keyValues.flatMap(({ key, value }) => valueEntries([...prefix, ...keyNames(key)], value));

const readEntries = (text: string): readonly StringEntry[] =>
  parseTOML(text).body[0].body.flatMap(node => (node.type === 'TOMLTable'
    ? entriesOf(node.resolvedKey.map(String), node.body)
    : entriesOf([], [node])));

const isPath = (path: readonly string[], expected: readonly string[]): boolean =>
  path.length === expected.length && path.every((part, index) => part === expected[index]);

// Replaces each entry's source with a plain string of its new value, ordered last first
const replaceAll = (
  text: string,
  replacements: readonly (readonly [StringEntry, string])[],
): string => replacements
  .toSorted(([left], [right]) => right.range[0] - left.range[0])
  .reduce((edited, [entry, value]) => {
    const [start, end] = entry.range;

    return `${edited.slice(0, start)}${JSON.stringify(value)}${edited.slice(end)}`;
  }, text);

/**
 * The manifest with its `[package]` table's `version` set to `version`.
 * Throws where the table declares none as a string, as a crate inheriting its
 * version from the workspace does.
 */
export const setPackageVersion = (text: string, version: string): string => {
  const entry = readEntries(text).find(({ path }) => isPath(path, ['package', 'version']));
  if (entry === undefined) {
    throw new Error('its [package] table declares no version string');
  }

  return replaceAll(text, [[entry, version]]);
};

const dependencyKinds = new Set(['build-dependencies', 'dependencies', 'dev-dependencies']);

// `<kind>.<key>.version`, or the same under `target.<cfg>`
const memberKeyOf = (path: readonly string[]): string | undefined => {
  const [scope, , ...targeted] = path;
  const [kind = '', key, field, ...rest] = scope === 'target' ? targeted : path;

  return field === 'version' && rest.length === 0 && dependencyKinds.has(kind) ? key : undefined;
};

// `workspace.dependencies.<key>.version`
const workspaceKeyOf = (path: readonly string[]): string | undefined => {
  const [workspace, table, key, field, ...rest] = path;
  const isDeclaration = workspace === 'workspace' && table === 'dependencies' &&
    field === 'version' && rest.length === 0;

  return isDeclaration ? key : undefined;
};

const operatorPattern = /^[<=>~^]*/v;

/**
 * The manifest with each dependency `versions` names, by the key the
 * manifest declares it under, requiring the version mapped to it. The
 * requirement keeps its operator. Every declaration of a key in `tables` is
 * updated, so a target-specific one moves with the rest. Throws for a key no
 * declaration in `tables` gives a version.
 */
export const setDependencyRequirements = (
  text: string,
  versions: ReadonlyMap<string, string>,
  tables: DependencyTables,
): string => {
  const keyOf = tables === 'workspace' ? workspaceKeyOf : memberKeyOf;
  const replacements = readEntries(text)
    .map(entry => ({ entry, key: keyOf(entry.path) ?? '' }))
    .filter(({ key }) => versions.has(key))
    .map(({ entry, key }) => ({
      entry,
      key,
      value: `${operatorPattern.exec(entry.value)?.[0] ?? ''}${versions.get(key) ?? ''}`,
    }));
  const updated = new Set(replacements.map(({ key }) => key));
  const missing = versions.keys().filter(key => !updated.has(key)).toArray();
  if (missing.length > 0) {
    throw new Error(`it declares no version for ${missing.join(', ')}`);
  }

  return replaceAll(text, replacements.map(({ entry, value }) => [entry, value] as const));
};

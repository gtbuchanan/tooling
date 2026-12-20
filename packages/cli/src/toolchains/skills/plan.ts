import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { type Document, type Pair, YAMLMap, isMap, isScalar, parseDocument } from 'yaml';
import { isGtbBuild } from '#src/core/discovery.js';
import type { Manifest } from '#src/core/manifest.js';
import { localeComparer } from '#src/core/sort.js';
import { readParsedManifest } from '#src/core/workspace.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { skills } from '#src/toolchains/skills/capabilities.js';
import { directDependencies, skillNames } from '#src/toolchains/skills/skill-dirs.js';

const gtbScope = '@gtbuchanan/';

const workspaceFilename = 'pnpm-workspace.yaml';

interface Project {
  readonly dir: string;
  readonly manifest: Manifest;
}

// The directory and each above it, up to and including the root
const ancestors = (dir: string, rootDir: string): readonly string[] =>
  (dir === rootDir || path.dirname(dir) === dir
    ? [dir]
    : [dir, ...ancestors(path.dirname(dir), rootDir)]);

/*
 * Where Node would resolve the dependency from the project: its own
 * `node_modules`, or one above it up to the root, where pnpm's hoisted linker
 * puts it. gtb only plans where it runs from an install or from the workspace
 * itself, so the dependencies are there to look at.
 */
const installedDir = (project: Project, name: string, rootDir: string): string | undefined =>
  ancestors(project.dir, rootDir)
    .map(dir => path.join(dir, 'node_modules', name))
    .find(dir => statSync(dir, { throwIfNoEntry: false }) !== undefined);

const hasSkills = (dir: string | undefined): boolean =>
  dir !== undefined && skillNames(dir).length > 0;

/*
 * pnpm links the skills of every project's direct dependencies, so every
 * project counts. A single-package root is also among `packages`, which the
 * set absorbs. The repository's own packages are its own code, so their
 * skills are approved whatever their scope; mise links the ones nothing
 * depends on.
 */
const approvedDependencies = ({ discovery }: PlanContext): readonly string[] => {
  const projects: readonly Project[] = [
    { dir: discovery.rootDir, manifest: readParsedManifest(discovery.rootDir) },
    ...discovery.packages,
  ];
  const dependencies = new Set(projects.flatMap(project => directDependencies(project.manifest)));
  const gtb = projects.flatMap(project => directDependencies(project.manifest)
    .filter(name => name.startsWith(gtbScope) &&
      hasSkills(installedDir(project, name, discovery.rootDir))));
  const workspace = discovery.packages
    .filter(pkg => pkg.capabilities.has(skills) && dependencies.has(pkg.name) &&
      hasSkills(pkg.dir))
    .map(pkg => pkg.name);

  return [...new Set([...gtb, ...workspace])].toSorted(localeComparer);
};

const keyOf = (pair: Pair): string => (isScalar(pair.key) ? String(pair.key.value) : '');

/*
 * Inserts the pair before the first key that sorts after it, so a key gtb adds
 * lands where a hand-sorted file would have it.
 */
const insertSorted = (map: YAMLMap, pair: Pair): void => {
  const key = keyOf(pair);
  const index = map.items.findIndex(item => localeComparer(keyOf(item), key) > 0);
  map.items.splice(index === -1 ? map.items.length : index, 0, pair);
};

/*
 * `permissions.rules` holds the package entries once a repository sets
 * `permissions.unused` beside it; otherwise `permissions` holds them itself.
 * An empty `permissions:` holds none yet.
 */
const findApprovals = (permissions: unknown): YAMLMap | undefined => {
  if (!isMap(permissions)) {
    return undefined;
  }
  const rules = permissions.get('rules');
  if (isMap(rules)) {
    return rules;
  }

  return permissions.has('unused') ? undefined : permissions;
};

/*
 * A value already there for the package is the repository's decision: a
 * `skills` value, `false` or a list of skills included, or an entry that
 * isn't a mapping at all. Only a missing one is gtb's to set.
 */
const isDecided = (approvals: YAMLMap | undefined, name: string): boolean => {
  if (approvals?.has(name) !== true) {
    return false;
  }
  const entry = approvals.get(name);

  return !isMap(entry) || entry.has('skills');
};

const addMap = (doc: Document, parent: YAMLMap, key: string): YAMLMap => {
  const map = new YAMLMap();
  if (parent.has(key)) {
    parent.set(key, map);
  } else {
    const pair = doc.createPair(key, map);
    // Top-level settings are separated by a blank line.
    pair.key.spaceBefore = parent === doc.contents && parent.items.length > 0;
    insertSorted(parent, pair);
  }

  return map;
};

// The map the package entries go in, created where it isn't there yet
const approvalsIn = (doc: Document, root: YAMLMap): YAMLMap => {
  const permissions = root.get('permissions');
  const found = findApprovals(permissions);
  if (found !== undefined) {
    return found;
  }

  return isMap(permissions)
    ? addMap(doc, permissions, 'rules')
    : addMap(doc, root, 'permissions');
};

const approve = (doc: Document, approvals: YAMLMap, name: string): void => {
  const entry = approvals.get(name);
  if (isMap(entry)) {
    entry.set('skills', true);
  } else {
    insertSorted(approvals, doc.createPair(name, { skills: true }));
  }
};

const approvalChange = (name: string): string => `${name} skills should be approved`;

const readWorkspaceFile = (filePath: string): string =>
  statSync(filePath, { throwIfNoEntry: false }) === undefined ? '' : readFileSync(filePath, 'utf8');

// `subject` names the setting at fault, or nothing for the whole file
const notMapping = (filePath: string, subject = ''): Finding => ({
  kind: 'problem',
  message: `${filePath}: ${subject}not a YAML mapping — fix it by hand`,
});

/**
 * Approves the agent skills of every `@gtbuchanan/*` package and workspace
 * package a project depends on directly and that ships skills, in
 * `pnpm-workspace.yaml`'s `permissions`, so `pnpm install` links them into
 * the agent skill directories. pnpm links nothing it hasn't been told to
 * trust.
 * @remarks
 * A value already present for a package is the repository's own decision,
 * and is never changed. An approval stays when a package stops shipping
 * skills, where it links nothing. A repository that pnpm doesn't install, or
 * that doesn't build with gtb, gets nothing.
 */
export const planSkillApprovals = (context: PlanContext): readonly Finding[] => {
  const { discovery } = context;
  if (!isGtbBuild(discovery) || discovery.cli.packageManager !== 'pnpm') {
    return [];
  }
  const filePath = path.join(discovery.rootDir, workspaceFilename);
  // Widened from the parsed type, so an empty file can take a fresh mapping.
  const doc: Document = parseDocument(readWorkspaceFile(filePath));
  const root = doc.contents ?? new YAMLMap();
  if (!isMap(root)) {
    return [notMapping(filePath)];
  }
  const permissions = root.get('permissions');
  if (permissions !== undefined && permissions !== null && !isMap(permissions)) {
    return [notMapping(filePath, 'permissions is ')];
  }
  const [first, ...rest] = approvedDependencies(context)
    .filter(name => !isDecided(findApprovals(permissions), name));
  if (first === undefined) {
    return [];
  }
  doc.contents = root;
  const approvals = approvalsIn(doc, root);
  for (const name of [first, ...rest]) {
    approve(doc, approvals, name);
  }

  return [{
    changes: [approvalChange(first), ...rest.map(approvalChange)],
    content: doc.toString({ singleQuote: true }),
    kind: 'write',
    path: filePath,
  }];
};

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { Manifest } from '#src/core/manifest.js';
import { toPosixRelative } from '#src/core/paths.js';
import { localeComparer } from '#src/core/sort.js';
import { readParsedManifest } from '#src/core/workspace.js';
import type { Finding } from '#src/tasks/toolchain.js';
import { skills } from '#src/toolchains/skills/capabilities.js';

const directDependencies = (manifest: Manifest): readonly string[] => [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}),
];

/*
 * Each directory under `skills/` holding a SKILL.md, by name. The SKILL.md
 * check alone also admits a directory that is a link.
 */
const skillNames = (dir: string): readonly string[] =>
  readdirSync(path.join(dir, 'skills'))
    .filter(name => existsSync(path.join(dir, 'skills', name, 'SKILL.md')));

const duplicateProblem = (
  rootDir: string,
  group: readonly (readonly [string, string])[],
): Finding => {
  const dirs = group.map(([, dir]) => dir).toSorted(localeComparer);

  return {
    kind: 'problem',
    message: `${rootDir}: the skills ${dirs.join(' and ')} share a name, so mise links ` +
      'neither — rename one',
  };
};

/**
 * The repository's own skills mise links, and the problems that keep any
 * from being linked.
 */
export interface MiseSkills {
  readonly problems: readonly Finding[];
  /**
   * Keyed by skill name, each with its directory as a POSIX path relative
   * to the root.
   */
  readonly skills: Readonly<Record<string, string>>;
}

/**
 * The repository's own skills that mise links.
 * @remarks
 * A package some workspace project depends on directly reaches the agents as
 * that project's dependency, through the package manager, so only a root
 * `skills/` and the skills of a package nothing depends on are listed here.
 */
export const miseSkills = (discovery: WorkspaceDiscovery): MiseSkills => {
  const { packages, root, rootDir } = discovery;
  const dependencies = new Set([
    readParsedManifest(rootDir),
    ...packages.map(pkg => pkg.manifest),
  ].flatMap(directDependencies));
  const dirs = new Set([
    ...(root.capabilities.has(skills) ? [rootDir] : []),
    ...packages
      .filter(pkg => pkg.capabilities.has(skills) &&
        (pkg.dir === rootDir || !dependencies.has(pkg.name)))
      .map(pkg => pkg.dir),
  ]);
  const entries = [...dirs].flatMap(dir => skillNames(dir)
    .map(name => [name, toPosixRelative(rootDir, path.join(dir, 'skills', name))] as const));
  const byName = [...Map.groupBy(entries, ([name]) => name)]
    .toSorted(([left], [right]) => localeComparer(left, right));

  return {
    problems: byName
      .filter(([, group]) => group.length > 1)
      .map(([, group]) => duplicateProblem(rootDir, group)),
    skills: Object.fromEntries(byName.flatMap(([, group]) => (group.length === 1 ? group : []))),
  };
};

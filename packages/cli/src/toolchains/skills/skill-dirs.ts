import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Manifest } from '#src/core/manifest.js';

/**
 * Every package a manifest depends on directly, of any kind a package manager
 * installs.
 */
export const directDependencies = (manifest: Manifest): readonly string[] => [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}),
];

/**
 * The skills a package ships: each directory under its `skills/` holding a
 * SKILL.md, by name, or none where it has no `skills/`.
 * @remarks
 * The SKILL.md check alone also admits a skill directory that is a link.
 */
export const skillNames = (dir: string): readonly string[] => {
  const skillsDir = path.join(dir, 'skills');

  return statSync(skillsDir, { throwIfNoEntry: false })?.isDirectory() === true
    ? readdirSync(skillsDir).filter(name => existsSync(path.join(skillsDir, name, 'SKILL.md')))
    : [];
};

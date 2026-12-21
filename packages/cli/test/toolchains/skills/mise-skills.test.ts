import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { discoverWorkspace } from '#src/core/discovery.js';
import { capabilities } from '#src/toolchains/index.js';
import { type MiseSkills, miseSkills } from '#src/toolchains/skills/mise-skills.js';
import { createTempDir, writeJson } from '#test/helpers.js';

/**
 * Writes a skill named `name` under `dir`'s `skills/`.
 */
const addSkill = (dir: string, name: string): void => {
  mkdirSync(path.join(dir, 'skills', name), { recursive: true });
  writeFileSync(path.join(dir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
};

/**
 * A monorepo with one package authoring the skill `skill`, which the root
 * depends on when `isDependedOn`. Returns the root and the package's
 * directory, relative to the root.
 */
const createMonorepo = (skill: string, isDependedOn: boolean) => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  const name = build.scopedPackageName();
  const dirName = build.packageName();
  writeJson(root, 'package.json', {
    devDependencies: isDependedOn ? { [name]: 'workspace:*' } : {},
    name: build.packageName(),
    private: true,
  });
  const pkgDir = path.join(root, 'packages', dirName);
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', { name });
  addSkill(pkgDir, skill);

  return { relativeDir: `packages/${dirName}`, root };
};

const plan = async (root: string): Promise<MiseSkills> =>
  miseSkills(await discoverWorkspace({ capabilities, cwd: root }));

const skillsOf = async (root: string): Promise<MiseSkills['skills']> => {
  const { skills } = await plan(root);

  return skills;
};

describe.concurrent(miseSkills, () => {
  it('lists each skill of a root skills directory', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { name: build.packageName() });
    const [first, second] = [build.packageName(), `${build.packageName()}-2`];
    addSkill(root, first);
    addSkill(root, second);

    await expect(skillsOf(root)).resolves.toStrictEqual({
      [first]: `skills/${first}`,
      [second]: `skills/${second}`,
    });
  });

  // A repository with no Node project runs gtb from mise
  it('lists the skills of a root with no package.json', async ({ expect }) => {
    const root = createTempDir();
    const skill = build.packageName();
    addSkill(root, skill);

    await expect(skillsOf(root)).resolves.toStrictEqual({ [skill]: `skills/${skill}` });
  });

  it('lists the skills of a package no project depends on', async ({ expect }) => {
    const skill = build.packageName();
    const { relativeDir, root } = createMonorepo(skill, false);

    await expect(skillsOf(root)).resolves
      .toStrictEqual({ [skill]: `${relativeDir}/skills/${skill}` });
  });

  it('leaves out the skills of a package a project depends on', async ({ expect }) => {
    const { root } = createMonorepo(build.packageName(), true);

    await expect(skillsOf(root)).resolves.toStrictEqual({});
  });

  it('skips a directory without a SKILL.md', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { name: build.packageName() });
    const skill = build.packageName();
    addSkill(root, skill);
    mkdirSync(path.join(root, 'skills', `${skill}-assets`));

    await expect(skillsOf(root)).resolves.toStrictEqual({ [skill]: `skills/${skill}` });
  });

  it('lists a skill whose directory is a link', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { name: build.packageName() });
    const skill = build.packageName();
    const target = createTempDir();
    writeFileSync(path.join(target, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
    mkdirSync(path.join(root, 'skills'));
    symlinkSync(target, path.join(root, 'skills', skill), 'junction');

    await expect(skillsOf(root)).resolves.toStrictEqual({ [skill]: `skills/${skill}` });
  });

  // mise would link only one of them, by whichever entry came last
  it('leaves out skills that share a name', async ({ expect }) => {
    const skill = build.packageName();
    const { root } = createMonorepo(skill, false);
    addSkill(root, skill);

    await expect(skillsOf(root)).resolves.not.toHaveProperty([skill]);
  });

  it('reports skills that share a name', async ({ expect }) => {
    const skill = build.packageName();
    const { relativeDir, root } = createMonorepo(skill, false);
    addSkill(root, skill);

    const { problems } = await plan(root);

    expect(problems).toStrictEqual([{
      kind: 'problem',
      message: `${root}: the skills ${relativeDir}/skills/${skill} and skills/${skill} share ` +
        'a name, so mise links neither — rename one',
    }]);
  });
});

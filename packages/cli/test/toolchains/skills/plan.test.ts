import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import type { Finding } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { planSkillApprovals } from '#src/toolchains/skills/plan.js';
import { createTempDir, writeJson } from '#test/helpers.js';

const cli = '@gtbuchanan/cli';
const eslintConfig = '@gtbuchanan/eslint-config';
const pnpm = 'pnpm@12.30.0';

interface RepoOptions {
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly installed?: readonly string[];
  readonly packageManager?: string;
  readonly workspaceYaml?: string;
}

interface Repo {
  readonly root: string;
  readonly workspacePath: string;
}

/**
 * Installs each package into `dir`'s `node_modules` as pnpm links it, with a
 * skill so the package counts as shipping one.
 */
const installWithSkills = (dir: string, names: readonly string[]): void => {
  for (const name of names) {
    const skillDir = path.join(dir, 'node_modules', name, 'skills', build.packageName());
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), '');
  }
};

/**
 * A pnpm root that depends on the CLI and has its skills installed, with
 * `workspaceYaml` as its `pnpm-workspace.yaml` when given.
 */
const createRepo = ({
  devDependencies = { [cli]: build.semverRange() },
  installed = Object.keys(devDependencies),
  packageManager = pnpm,
  workspaceYaml,
}: RepoOptions = {}): Repo => {
  const root = createTempDir();
  writeJson(root, 'package.json', {
    devDependencies,
    name: build.packageName(),
    packageManager,
    private: true,
  });
  installWithSkills(root, installed);
  const workspacePath = path.join(root, 'pnpm-workspace.yaml');
  if (workspaceYaml !== undefined) {
    writeFileSync(workspacePath, workspaceYaml);
  }

  return { root, workspacePath };
};

/**
 * Adds a workspace package depending on `dependencies`, installed into its own
 * `node_modules` unless `isHoisted`, where they are left for the root's.
 * Returns the package's directory.
 */
const addPackage = (
  root: string,
  dependencies: Readonly<Record<string, string>>,
  { isHoisted = false, name = build.packageName() } = {},
): string => {
  const dir = path.join(root, 'packages', build.packageName());
  mkdirSync(dir, { recursive: true });
  writeJson(dir, 'package.json', { dependencies, name });
  installWithSkills(isHoisted ? root : dir, Object.keys(dependencies));

  return dir;
};

const plan = async (root: string): Promise<readonly Finding[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });

  return planSkillApprovals(createPlanContext(discovery));
};

describe.concurrent(planSkillApprovals, () => {
  it('approves the skills of a gtb package the root depends on', async ({ expect }) => {
    const { root, workspacePath } = createRepo();

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: `permissions:\n  '${cli}':\n    skills: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('approves the skills of a gtb package a workspace package depends on', async ({ expect }) => {
    const { root, workspacePath } = createRepo({ workspaceYaml: 'packages:\n  - packages/*\n' });
    addPackage(root, { [eslintConfig]: build.semverRange() });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`, `${eslintConfig} skills should be approved`],
      content: 'packages:\n  - packages/*\n\npermissions:\n' +
        `  '${cli}':\n    skills: true\n  '${eslintConfig}':\n    skills: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('places a new permissions setting among the top-level keys in order', async ({ expect }) => {
    const { root, workspacePath } = createRepo({
      workspaceYaml: 'engineStrict: true\n\nstrictPeerDependencies: true\n',
    });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: 'engineStrict: true\n\npermissions:\n' +
        `  '${cli}':\n    skills: true\n\nstrictPeerDependencies: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('adds the approval to an existing entry for the package', async ({ expect }) => {
    const { root, workspacePath } = createRepo({
      workspaceYaml: `permissions:\n  '${cli}':\n    build: true\n`,
    });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: `permissions:\n  '${cli}':\n    build: true\n    skills: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('writes under permissions.rules where the repository uses it', async ({ expect }) => {
    const { root, workspacePath } = createRepo({
      workspaceYaml: 'permissions:\n  unused: warn\n  rules:\n    esbuild:\n      build: true\n',
    });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: 'permissions:\n  unused: warn\n  rules:\n' +
        `    '${cli}':\n      skills: true\n    esbuild:\n      build: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('skips a gtb package that ships no skills', async ({ expect }) => {
    const { root } = createRepo({
      devDependencies: { [cli]: build.semverRange(), [eslintConfig]: build.semverRange() },
      installed: [eslintConfig],
      workspaceYaml: `permissions:\n  '${eslintConfig}':\n    skills: true\n`,
    });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('leaves a skills decision the repository made', async ({ expect }) => {
    const { root } = createRepo({
      workspaceYaml: `permissions:\n  '${cli}':\n    skills: false\n`,
    });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('ignores dependencies outside the gtb scope', async ({ expect }) => {
    const { root } = createRepo({
      devDependencies: {
        [build.scopedPackageName()]: build.semverRange(),
        [cli]: build.semverRange(),
      },
      workspaceYaml: `permissions:\n  '${cli}':\n    skills: true\n`,
    });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('reports a pnpm-workspace.yaml that is not a mapping', async ({ expect }) => {
    const { root, workspacePath } = createRepo({ workspaceYaml: '- packages/*\n' });

    await expect(plan(root)).resolves.toStrictEqual([{
      kind: 'problem',
      message: `${workspacePath}: not a YAML mapping — fix it by hand`,
    }]);
  });

  it('plans nothing for a repository pnpm does not install', async ({ expect }) => {
    const { root } = createRepo({ packageManager: 'npm@11.0.0' });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('plans nothing for a root that does not depend on the CLI', async ({ expect }) => {
    const { root } = createRepo({ devDependencies: { [eslintConfig]: build.semverRange() } });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('approves the skills of a gtb package hoisted to the root', async ({ expect }) => {
    const { root } = createRepo({ workspaceYaml: 'packages:\n  - packages/*\n' });
    addPackage(root, { [eslintConfig]: build.semverRange() }, { isHoisted: true });

    const [write] = await plan(root);

    expect(write).toHaveProperty('changes', [
      `${cli} skills should be approved`,
      `${eslintConfig} skills should be approved`,
    ]);
  });

  it('approves the skills of a workspace package a project depends on', async ({ expect }) => {
    const lib = build.scopedPackageName();
    const { root } = createRepo({
      devDependencies: { [cli]: build.semverRange(), [lib]: 'workspace:*' },
      installed: [cli],
      workspaceYaml: `packages:\n  - packages/*\n\npermissions:\n  '${cli}':\n    skills: true\n`,
    });
    const libDir = addPackage(root, {}, { name: lib });
    const skillDir = path.join(libDir, 'skills', build.packageName());
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), '');

    const [write] = await plan(root);

    expect(write).toHaveProperty('changes', [`${lib} skills should be approved`]);
  });

  it('skips a gtb package whose skills directory holds no skill', async ({ expect }) => {
    const { root } = createRepo({ installed: [] });
    mkdirSync(path.join(root, 'node_modules', cli, 'skills', build.packageName()), {
      recursive: true,
    });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('fills an empty permissions setting', async ({ expect }) => {
    const { root, workspacePath } = createRepo({ workspaceYaml: 'permissions:\n' });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: `permissions:\n  '${cli}':\n    skills: true\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('reports a permissions setting that is not a mapping', async ({ expect }) => {
    const { root, workspacePath } = createRepo({ workspaceYaml: 'permissions: []\n' });

    await expect(plan(root)).resolves.toStrictEqual([{
      kind: 'problem',
      message: `${workspacePath}: permissions is not a YAML mapping — fix it by hand`,
    }]);
  });

  // pnpm's docs put the package selectors under rules once unused is set
  it('writes under a new permissions.rules beside unused', async ({ expect }) => {
    const { root, workspacePath } = createRepo({
      workspaceYaml: 'permissions:\n  unused: warn\n',
    });

    await expect(plan(root)).resolves.toStrictEqual([{
      changes: [`${cli} skills should be approved`],
      content: `permissions:\n  rules:\n    '${cli}':\n      skills: true\n  unused: warn\n`,
      kind: 'write',
      path: workspacePath,
    }]);
  });

  it('leaves an entry for the package that is not a mapping', async ({ expect }) => {
    const { root } = createRepo({ workspaceYaml: `permissions:\n  '${cli}': false\n` });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });
});

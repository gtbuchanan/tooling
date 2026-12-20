import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { parse as parseToml } from 'smol-toml';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import type { Finding } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { planMiseFragment } from '#src/toolchains/mise/plan.js';
import { miseTasks } from '#src/toolchains/mise/tasks.js';
import { createTempDir, writeJson } from '#test/helpers.js';

/*
 * The mise task probe reports no tasks, since running mise would make the
 * findings depend on the machine.
 */
const findingsOf = async (root: string): Promise<readonly Finding[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });
  const probes = new Map([...discovery.root.probes, [miseTasks, { kind: 'resolved', tasks: [] }]]);

  return planMiseFragment(createPlanContext({
    ...discovery,
    root: { ...discovery.root, probes },
  }));
};

const fragmentOf = async (root: string): Promise<unknown> => {
  const findings = await findingsOf(root);
  const write = findings.find(finding => finding.kind === 'write');

  return write?.kind === 'write' ? parseToml(write.content) : undefined;
};

/**
 * A single-package root with a mise config and a skill named `skill` in each
 * of `dirs`, relative to the root.
 */
const createRoot = (skill: string, dirs: readonly string[]): string => {
  const root = createTempDir();
  writeJson(root, 'package.json', {
    devDependencies: { '@gtbuchanan/cli': build.semverRange() },
    name: build.packageName(),
  });
  writeFileSync(path.join(root, 'mise.toml'), '');
  for (const dir of dirs) {
    mkdirSync(path.join(root, dir, 'skills', skill), { recursive: true });
    writeFileSync(path.join(root, dir, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
  }

  return root;
};

describe.concurrent(planMiseFragment, () => {
  it('declares the repository\'s own skills', async ({ expect }) => {
    const skill = build.packageName();
    const root = createRoot(skill, ['.']);

    await expect(fragmentOf(root)).resolves
      .toHaveProperty(['skills', skill], { source: `path:skills/${skill}` });
  });

  it('reports skills that share a name', async ({ expect }) => {
    const skill = build.packageName();
    const pkgDir = `packages/${build.packageName()}`;
    const root = createRoot(skill, ['.', pkgDir]);
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeJson(path.join(root, pkgDir), 'package.json', { name: build.scopedPackageName() });

    const findings = await findingsOf(root);

    expect(findings).toContainEqual({
      kind: 'problem',
      message: `${root}: the skills ${pkgDir}/skills/${skill} and skills/${skill} share a name, ` +
        'so mise links neither — rename one',
    });
  });
});

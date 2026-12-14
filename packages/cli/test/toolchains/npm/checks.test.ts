import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import { capabilities } from '#src/toolchains/index.js';
import { planPublishableDependencies } from '#src/toolchains/npm/checks.js';
import { createTempDir, writeJson } from '#test/helpers.js';
import { createWorkspaceDepProject } from '#test/toolchains/npm/fixtures.js';

/*
 * Every rule here is drift only a hand edit fixes, so the plan finds problems
 * and never a write.
 */
const check = async (root: string): Promise<readonly string[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });

  return planPublishableDependencies(createPlanContext(discovery)).map((finding) => {
    if (finding.kind === 'write') {
      throw new Error(`planned a write to ${finding.path}`);
    }
    return finding.message;
  });
};

describe.concurrent(planPublishableDependencies, () => {
  it('reports a published package that depends on a private one', async ({ expect }) => {
    const { consumer, dependency, root } = createWorkspaceDepProject();

    const messages = await check(root);

    expect(messages).toStrictEqual([expect.stringContaining(dependency.name)]);
    expect(messages[0]).toContain(consumer.dir);
  });

  it('reports a private workspace peerDependency', async ({ expect }) => {
    const { dependency, root } = createWorkspaceDepProject({
      field: 'peerDependencies',
    });

    await expect(check(root)).resolves.toStrictEqual([expect.stringContaining(dependency.name)]);
  });

  it('reports a private workspace optionalDependency', async ({ expect }) => {
    const { dependency, root } = createWorkspaceDepProject({
      field: 'optionalDependencies',
    });

    await expect(check(root)).resolves.toStrictEqual([expect.stringContaining(dependency.name)]);
  });

  it('reports a dependency on the private workspace root', async ({ expect }) => {
    const root = createTempDir();
    const rootName = build.scopedPackageName();
    writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      "packages:\n  - 'packages/*'\n",
    );
    writeJson(root, 'package.json', { name: rootName, private: true });
    const pkgDir = path.join(root, 'packages', build.packageName());
    mkdirSync(pkgDir, { recursive: true });
    writeJson(pkgDir, 'package.json', {
      dependencies: { [rootName]: 'workspace:*' },
      name: build.scopedPackageName(),
      publishConfig: { directory: build.publishDirectory() },
    });

    await expect(check(root)).resolves.toStrictEqual([expect.stringContaining(rootName)]);
  });

  it('passes when the workspace dependency is published', async ({ expect }) => {
    const { root } = createWorkspaceDepProject({ dependencyPublished: true });

    await expect(check(root)).resolves.toStrictEqual([]);
  });

  it('passes when the private package is only a devDependency', async ({ expect }) => {
    const { root } = createWorkspaceDepProject({ field: 'devDependencies' });

    await expect(check(root)).resolves.toStrictEqual([]);
  });

  it('passes when the private workspace package is bundled', async ({ expect }) => {
    const { root } = createWorkspaceDepProject({ bundled: true });

    await expect(check(root)).resolves.toStrictEqual([]);
  });

  it('passes when the depending package is itself private', async ({ expect }) => {
    const { root } = createWorkspaceDepProject({ consumerPublished: false });

    await expect(check(root)).resolves.toStrictEqual([]);
  });

  it('passes when the private package is pinned to a registry range', async ({ expect }) => {
    const { root } = createWorkspaceDepProject({ specifier: build.semverRange() });

    await expect(check(root)).resolves.toStrictEqual([]);
  });
});

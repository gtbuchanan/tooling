import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import type { Finding } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { planPklProjects } from '#src/toolchains/pkl/plan.js';
import { createPklWorkspace, createTempDir, pklProjectSource, writeJson } from '#test/helpers.js';

const plan = async (root: string): Promise<readonly Finding[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });

  return planPklProjects(createPlanContext(discovery));
};

/*
 * The content of the single write planned for `root`, failing on any other
 * outcome.
 */
const plannedContent = async (root: string): Promise<string> => {
  const [finding, ...rest] = await plan(root);
  if (finding?.kind !== 'write' || rest.length > 0) {
    throw new Error(`expected one write, planned ${JSON.stringify(await plan(root))}`);
  }
  return finding.content;
};

/**
 * Scaffolds a single-package repo (root = package) with a publishable Pkl
 * package whose `PklProject` holds none of the sync-owned fields yet.
 */
const writePublishablePkg = (
  root: string,
  manifest: Record<string, unknown>,
  name: string,
): void => {
  writeJson(root, 'package.json', manifest);
  writeFileSync(path.join(root, 'Defaults.pkl'), 'module Defaults\n');
  writeFileSync(
    path.join(root, 'PklProject'),
    `amends "pkl:Project"\n\npackage {\n  name = "${name}"\n}\n`,
  );
};

describe.concurrent(planPklProjects, () => {
  it('plans the patched package block, preserving the author-owned name', async ({ expect }) => {
    const ws = createPklWorkspace();
    const filePath = path.join(ws.pkgDir, 'PklProject');
    const synced = pklProjectSource({ name: ws.name, repoPath: ws.repoPath, version: ws.version });
    writeFileSync(filePath, synced.replace(`"${ws.version}"`, '"0.0.0-stale"'));

    await expect(plan(ws.root)).resolves.toStrictEqual([{
      changes: ['out of date'],
      content: synced,
      kind: 'write',
      path: filePath,
    }]);
  });

  it('plans nothing when the PklProject is up to date', async ({ expect }) => {
    const ws = createPklWorkspace();

    await expect(plan(ws.root)).resolves.toStrictEqual([]);
  });

  it('inserts a v<version> packageZipUrl tag for a single-package repo', async ({ expect }) => {
    const root = createTempDir();
    const homepage = build.gitHubRepoUrl();
    const name = build.packageName();
    writePublishablePkg(
      root,
      { homepage, name: `@scope/${name}`, version: build.semverVersion() },
      name,
    );
    const repoPath = homepage.replace(/^https?:\/\//v, '');

    await expect(plannedContent(root)).resolves.toContain(
      String.raw`packageZipUrl = "https://${repoPath}/releases/download/v\(version)/`,
    );
  });

  it('throws when a publishable package is missing its version', async ({ expect }) => {
    const root = createTempDir();
    const name = build.packageName();
    writePublishablePkg(root, { homepage: build.gitHubRepoUrl(), name: `@scope/${name}` }, name);

    await expect(plan(root)).rejects.toThrow(/missing "version"/v);
  });

  it('throws when the repository URL is missing', async ({ expect }) => {
    const root = createTempDir();
    const name = build.packageName();
    writePublishablePkg(root, { name: `@scope/${name}`, version: build.semverVersion() }, name);

    await expect(plan(root)).rejects.toThrow(/homepage or repository\.url/v);
  });

  it('falls back to repository.url when homepage is absent', async ({ expect }) => {
    const root = createTempDir();
    const name = build.packageName();
    writePublishablePkg(root, {
      name: `@scope/${name}`,
      repository: { type: 'git', url: 'https://github.com/o/r' },
      version: build.semverVersion(),
    }, name);

    await expect(plannedContent(root)).resolves
      .toContain(String.raw`baseUri = "package://github.com/o/r/\(name)"`);
  });

  it('ignores packages without Pkl source', async ({ expect }) => {
    const root = createTempDir();
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeJson(root, 'package.json', { private: true });
    const pkgDir = path.join(root, 'packages', build.packageName());
    mkdirSync(pkgDir, { recursive: true });
    writeJson(pkgDir, 'package.json', { name: build.scopedPackageName() });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('ignores a Pkl project without a package block', async ({ expect }) => {
    const ws = createPklWorkspace({ publishable: false });

    await expect(plan(ws.root)).resolves.toStrictEqual([]);
  });
});

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { executePublishPkl, planPklRelease } from '#src/release/pkl-release.js';
import {
  type ReleaseStubOptions,
  captureLogger,
  createPklWorkspace,
  createTempDir,
  stubReleaseDeps,
  writeJson,
} from '#test/helpers.js';

/**
 * Injected deps rooted at the workspace under test.
 */
const stubDeps = (
  cwd: string,
  options: ReleaseStubOptions = {},
) => stubReleaseDeps({ ...options, cwd });

describe.concurrent(planPklRelease, () => {
  it('uses an unscoped <name>@<version> tag for a monorepo member', ({ expect }) => {
    const plan = planPklRelease('/repo/packages/hk-config', 'hk-config', '1.2.3', true);
    const assetDir = path.join('/repo/packages/hk-config', 'dist', 'packages', 'pkl');

    expect(plan.tag).toBe('hk-config@1.2.3');
    expect(plan.assets).toStrictEqual([
      path.join(assetDir, 'hk-config@1.2.3'),
      path.join(assetDir, 'hk-config@1.2.3.sha256'),
      path.join(assetDir, 'hk-config@1.2.3.zip'),
      path.join(assetDir, 'hk-config@1.2.3.zip.sha256'),
    ]);
  });

  it('uses a plain v<version> tag for a single-package repo', ({ expect }) => {
    const plan = planPklRelease('/repo', 'lib', '1.2.3', false);

    // Mirrors changesets' single-package tag; assets keep the <name>@<version> basename.
    expect(plan.tag).toBe('v1.2.3');
    expect(plan.assets[2]).toBe(path.join('/repo', 'dist', 'packages', 'pkl', 'lib@1.2.3.zip'));
  });
});

describe.concurrent(executePublishPkl, () => {
  it('creates a release tagging HEAD with the assets when none exists', async ({ expect }) => {
    const ws = createPklWorkspace();
    const { deps, published, sha } = stubDeps(ws.root);

    await executePublishPkl(deps);

    const tag = `${ws.name}@${ws.version}`;

    expect(published().map(({ tag: released, target }) => [released, target]))
      .toStrictEqual([[tag, sha]]);
    expect(published()[0]?.assets).toContain(
      path.join(ws.pkgDir, 'dist', 'packages', 'pkl', `${tag}.zip`),
    );
  });

  it('publishes a single-package repo with a plain v<version> tag', async ({ expect }) => {
    const root = createTempDir();
    const version = build.semverVersion();
    const name = build.packageName();
    writeJson(root, 'package.json', { name: `@scope/${name}`, version });
    writeFileSync(path.join(root, 'Defaults.pkl'), 'module Defaults\n');
    writeFileSync(
      path.join(root, 'PklProject'),
      `amends "pkl:Project"\n\npackage {\n  name = "${name}"\n  version = "${version}"\n}\n`,
    );
    const { deps, published } = stubDeps(root);

    await executePublishPkl(deps);

    expect(published().map(({ tag }) => tag)).toStrictEqual([`v${version}`]);
  });

  it('uses the matching CHANGELOG.md section as the release notes', async ({ expect }) => {
    const ws = createPklWorkspace();
    writeFileSync(
      path.join(ws.pkgDir, 'CHANGELOG.md'),
      `# pkg\n\n## ${ws.version}\n\n### Minor Changes\n\n- Added a thing\n\n## 0.0.1\n\n- old\n`,
    );
    const { deps, published } = stubDeps(ws.root);

    await executePublishPkl(deps);

    expect(published()[0]?.notes).toBe('### Minor Changes\n\n- Added a thing');
  });

  it('skips when the release already exists', async ({ expect }) => {
    const ws = createPklWorkspace();
    const { deps, published } = stubDeps(ws.root, {
      published: [`${ws.name}@${ws.version}`],
    });

    await executePublishPkl(deps);

    expect(published()).toStrictEqual([]);
  });

  it('throws when the PklProject is missing its package identity', async ({ expect }) => {
    const ws = createPklWorkspace();
    writeFileSync(
      path.join(ws.pkgDir, 'PklProject'),
      'amends "pkl:Project"\n\npackage {\n  version = "1.0.0"\n}\n',
    );
    const { deps } = stubDeps(ws.root);

    await expect(executePublishPkl(deps)).rejects.toThrow(/package\.name or package\.version/v);
  });

  it('no-ops when there are no Pkl packages', async ({ expect }) => {
    const root = createTempDir();
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeJson(root, 'package.json', { name: build.packageName(), private: true });
    const captured = captureLogger();
    const { deps, published } = stubDeps(root, { logger: captured.logger });

    await executePublishPkl(deps);

    expect(published()).toStrictEqual([]);
    expect(captured.out()).toContain('no Pkl packages to publish');
  });
});

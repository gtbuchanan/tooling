import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { executePublishNpmReleases } from '#src/release/npm-release.js';
import {
  type ReleaseStubOptions,
  captureLogger,
  createNpmWorkspace,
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

describe.concurrent(executePublishNpmReleases, () => {
  it('creates a release tagging HEAD when none exists', async ({ expect }) => {
    const ws = createNpmWorkspace();
    const { deps, published, sha } = stubDeps(ws.root);

    await executePublishNpmReleases(deps);

    const tag = `${ws.name}@${ws.version}`;

    expect(published().map(({ assets, notes, tag: released, target }) =>
      ({ assets, notes, tag: released, target })))
      .toStrictEqual([{ assets: [], notes: tag, tag, target: sha }]);
  });

  it('releases a single-package repo with a plain v<version> tag', async ({ expect }) => {
    const root = createTempDir();
    const version = build.semverVersion();
    writeJson(root, 'package.json', {
      name: build.scopedPackageName(),
      publishConfig: { directory: build.publishDirectory() },
      version,
    });
    const { deps, published } = stubDeps(root);

    await executePublishNpmReleases(deps);

    expect(published().map(({ tag }) => tag)).toStrictEqual([`v${version}`]);
  });

  it('uses the matching CHANGELOG.md section as the release notes', async ({ expect }) => {
    const ws = createNpmWorkspace();
    writeFileSync(
      path.join(ws.pkgDir, 'CHANGELOG.md'),
      `# pkg\n\n## ${ws.version}\n\n### Minor Changes\n\n- Added a thing\n\n## 0.0.1\n\n- old\n`,
    );
    const { deps, published } = stubDeps(ws.root);

    await executePublishNpmReleases(deps);

    expect(published()[0]?.notes).toBe('### Minor Changes\n\n- Added a thing');
  });

  it('skips when the release already exists', async ({ expect }) => {
    const ws = createNpmWorkspace();
    const { deps, published } = stubDeps(ws.root, {
      published: [`${ws.name}@${ws.version}`],
    });

    await executePublishNpmReleases(deps);

    expect(published()).toStrictEqual([]);
  });

  it('throws when the manifest is missing its package identity', async ({ expect }) => {
    const ws = createNpmWorkspace();
    writeJson(ws.pkgDir, 'package.json', {
      publishConfig: { directory: build.publishDirectory() },
      version: build.semverVersion(),
    });
    const { deps } = stubDeps(ws.root);

    await expect(executePublishNpmReleases(deps)).rejects.toThrow(/name or version/v);
  });

  it('no-ops when no package is published', async ({ expect }) => {
    const root = createTempDir();
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeJson(root, 'package.json', { name: build.packageName(), private: true });
    const captured = captureLogger();
    const { deps, published } = stubDeps(root, { logger: captured.logger });

    await executePublishNpmReleases(deps);

    expect(published()).toStrictEqual([]);
    expect(captured.out()).toContain('no published npm packages');
  });
});

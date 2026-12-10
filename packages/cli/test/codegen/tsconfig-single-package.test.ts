import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { runSync } from '#src/codegen/commands/sync.js';
import { runVerify } from '#src/codegen/commands/verify.js';
import { readJsonFile } from '#src/core/file-writer.js';
import { captureLogger, createTempDir, writeJson } from '#test/helpers.js';

/**
 * Scaffolds a repo whose root _is_ the lone package — a `pnpm-workspace.yaml`
 * carrying settings but no `packages` globs, so discovery falls back to
 * single-package mode with `pkg.dir === rootDir`.
 */
const createSinglePackageProject = (): string => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'linkWorkspacePackages: true\n');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeJson(root, 'package.json', {
    devDependencies: {
      '@gtbuchanan/cli': build.semverRange(),
      '@gtbuchanan/tsconfig': build.semverRange(),
    },
    name: build.scopedPackageName(),
    publishConfig: { directory: build.publishDirectory() },
    scripts: {},
    version: build.semverVersion(),
  });
  writeFileSync(path.join(root, 'tsconfig.base.json'), '{}');

  return root;
};

const syncTsconfigs = async (root: string): Promise<void> => {
  await runSync({
    cwd: root,
    force: true,
    logger: captureLogger().logger,
  });
};

describe.concurrent('single-package tsconfigs', () => {
  it('writes tsconfigs that resolve inside the repo', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncTsconfigs(root);

    for (const name of ['tsconfig.json', 'tsconfig.build.json']) {
      expect(readJsonFile(path.join(root, name)))
        .toHaveProperty('extends', './tsconfig.base.json');
    }
  });

  it('keeps the emit options the build task needs', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncTsconfigs(root);

    expect(readJsonFile(path.join(root, 'tsconfig.build.json'))).toMatchObject({
      compilerOptions: { declaration: true, outDir: 'dist/source', rootDir: '.' },
      include: ['bin', 'src'],
    });
  });

  it('leaves no drift for verify to report', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncTsconfigs(root);

    await expect(runVerify({ cwd: root })).resolves.toStrictEqual([]);
  });

  it('stays idempotent across repeated syncs', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncTsconfigs(root);
    const first = readJsonFile(path.join(root, 'tsconfig.build.json'));
    await syncTsconfigs(root);

    expect(readJsonFile(path.join(root, 'tsconfig.build.json'))).toStrictEqual(first);
  });
});

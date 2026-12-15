import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { runSync } from '#src/codegen/commands/sync.js';
import { runVerify } from '#src/codegen/commands/verify.js';
import { readJsonFile, writeJsonFile } from '#src/core/file-writer.js';
import { captureLogger, createTempDir, readScripts, writeJson } from '#test/helpers.js';

/**
 * Scaffolds a repo whose root _is_ the lone package — a `pnpm-workspace.yaml`
 * carrying settings but no `packages` globs, so discovery falls back to
 * single-package mode with `pkg.dir === rootDir`.
 */
const createSinglePackageProject = (): string => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'linkWorkspacePackages: true\n');
  mkdirSync(path.join(root, 'skills'), { recursive: true });
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'test'), { recursive: true });
  writeJson(root, 'package.json', {
    devDependencies: {
      '@gtbuchanan/cli': build.semverRange(),
      '@gtbuchanan/eslint-config': build.semverRange(),
      '@gtbuchanan/tsconfig': build.semverRange(),
      '@gtbuchanan/vitest-config': build.semverRange(),
      'turbo': build.semverRange(),
    },
    name: build.scopedPackageName(),
    publishConfig: { directory: build.publishDirectory() },
    scripts: {},
    version: build.semverVersion(),
  });

  return root;
};

const syncScripts = async (root: string): Promise<void> => {
  await runSync({
    cwd: root,
    force: true,
    logger: captureLogger().logger,
  });
};

/**
 * Adds a hand-written check script shadowing the turbo task of the same
 * name, leaving the rest of the manifest (and so discovery) intact. Sync
 * removes only the alias it wrote itself, so this one stays for verify.
 */
const addShadowingCheckScript = (root: string): void => {
  const filePath = path.join(root, 'package.json');
  const manifest = readJsonFile(filePath);
  writeJsonFile(filePath, {
    ...manifest,
    scripts: { ...readScripts(root), check: 'turbo run check --continue' },
  });
};

describe.concurrent('single-package root scripts', () => {
  it('generates no script that would re-enter turbo', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncScripts(root);

    const turboCallers = Object.entries(readScripts(root))
      .filter(([, value]) => value.includes('turbo'))
      .map(([name]) => name);

    expect(turboCallers).toStrictEqual([]);
  });

  it('keeps the leaf scripts that dispatch through gtb task', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncScripts(root);

    expect(readScripts(root)).toMatchObject({
      'deploy:skills': 'gtb task deploy:skills',
      'lint:eslint': 'gtb task lint:eslint',
      'test:vitest:fast': 'gtb task test:vitest:fast',
      'typecheck:ts': 'gtb task typecheck:ts',
    });
  });

  it('leaves no drift for verify to report', async ({ expect }) => {
    const root = createSinglePackageProject();

    await syncScripts(root);

    await expect(runVerify({ cwd: root })).resolves.toStrictEqual([]);
  });

  it('reports a leftover aggregate script as drift', async ({ expect }) => {
    const root = createSinglePackageProject();
    await syncScripts(root);
    addShadowingCheckScript(root);

    const drift = await runVerify({ cwd: root });

    expect(drift).toStrictEqual([
      `${root}: script 'check' shadows the turbo task of the same name — ` +
      "delete it and run 'gtb turbo run check' instead",
    ]);
  });

  it('suppresses the shadowing report through the ignored set', async ({ expect }) => {
    const root = createSinglePackageProject();
    await syncScripts(root);
    addShadowingCheckScript(root);

    const drift = await runVerify({ cwd: root, ignored: new Set(['check']) });

    expect(drift).toStrictEqual([]);
  });
});

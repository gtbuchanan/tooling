import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { runVerify } from '#src/codegen/commands/verify.js';
import { createTempDir, initProject, writeJson } from '#test/helpers.js';

/**
 * Task definitions for a package configuration, as authored.
 */
type PackageTasks = Record<string, unknown>;

interface GenerateProject {
  readonly configPath: string;
  readonly pkgDir: string;
  readonly root: string;
}

interface GenerateProjectOptions {
  /**
   * `generate:*` scripts the package declares.
   */
  readonly scripts: readonly string[];
  /**
   * Package configuration tasks, or `undefined` to write no config at all.
   */
  readonly tasks?: PackageTasks | undefined;
  /**
   * `extends` value for the package configuration. Defaults to `['//']`.
   */
  readonly extendsValue?: readonly string[] | undefined;
  /**
   * Single-package repo (no pnpm-workspace.yaml). Defaults to `false`.
   */
  readonly singlePackage?: boolean;
}

/**
 * Scaffolds a temp workspace whose one package declares `generate:*`
 * scripts, then writes the package configuration described by `options`.
 */
const createGenerateProject = async (options: GenerateProjectOptions): Promise<GenerateProject> => {
  const root = createTempDir();
  const scripts = Object.fromEntries(
    options.scripts.map(name => [name, `${build.packageName()} generate`]),
  );

  if (options.singlePackage === true) {
    writeJson(root, 'package.json', {
      devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
      name: build.packageName(),
      scripts,
      version: '0.0.0',
    });
    /*
     * The root is the package here, and `initProject` writes a root
     * tsconfig.json — so seed one first, otherwise discovery gains a
     * TypeScript capability between generating turbo.json and verifying it.
     */
    writeFileSync(path.join(root, 'tsconfig.json'), '{}');
    await initProject(root);
    return { configPath: path.join(root, 'turbo.json'), pkgDir: root, root };
  }

  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  writeJson(root, 'package.json', {
    devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
    name: build.packageName(),
    private: true,
  });

  const pkgDir = path.join(root, 'packages', build.packageName());
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', { name: build.scopedPackageName(), scripts });
  await initProject(root);

  const configPath = path.join(pkgDir, 'turbo.json');
  if (options.tasks !== undefined) {
    writeJson(pkgDir, 'turbo.json', {
      extends: options.extendsValue ?? ['//'],
      tasks: options.tasks,
    });
  }

  return { configPath, pkgDir, root };
};

/**
 * turbo's marker for keeping the root's `dependsOn` in a package override.
 */
const extendsRoot = '$TURBO_EXTENDS$';

const unextendedMessage = (configPath: string): string =>
  `${configPath}: task 'generate' must list '${extendsRoot}' first ` +
  'to keep the root\'s ^generate';

const verifyTurbo = async (
  root: string,
  ignored?: ReadonlySet<string>,
): Promise<readonly string[]> =>
  runVerify({
    cwd: root,
    ...(ignored !== undefined && { ignored }),
  });

describe.concurrent('generate task verification', () => {
  it('passes when the package configuration declares outputs', async ({ expect }) => {
    const { root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { inputs: ['schema.prisma'], outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([]);
  });

  it('passes when the leaf opts out of caching instead', async ({ expect }) => {
    const { root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { cache: false },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([]);
  });

  it('reports a package with generate scripts and no configuration', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({ scripts: ['generate:prisma'] });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: missing — add a package configuration defining generate:* tasks`,
    ]);
  });

  it('reports a configuration that does not extend the root', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      extendsValue: [],
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([`${configPath}: must extend '//'`]);
  });

  it('reports a configuration with no extends key', async ({ expect }) => {
    const { configPath, pkgDir, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: { generate: {} },
    });
    writeJson(pkgDir, 'turbo.json', {
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([`${configPath}: must extend '//'`]);
  });

  it('reports an aggregate that depends on nothing', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': {},
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate' must depend on 'generate:prisma'`,
      unextendedMessage(configPath),
    ]);
  });

  /*
   * A package's `dependsOn` replaces the root's, so without the marker the
   * root's `^generate` stops here and a dependency two hops away races.
   */
  it('reports an aggregate that drops the root\'s dependencies', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: ['generate:prisma'] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([unextendedMessage(configPath)]);
  });

  it('reports a marker that is not the first entry', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: ['generate:prisma', extendsRoot] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([unextendedMessage(configPath)]);
  });

  it('reports a marker on a task that opts out of inheritance', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'], extends: false },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([unextendedMessage(configPath)]);
  });

  it('accepts an explicit ^generate in place of the marker', async ({ expect }) => {
    const { root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: ['^generate', 'generate:prisma'] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([]);
  });

  it('reports a script left out of the generate aggregate', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:paraglide', 'generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:paraglide': { outputs: ['messages/**'] },
        'generate:prisma': { outputs: ['generated/**'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate' must depend on 'generate:paraglide'`,
    ]);
  });

  it('reports a configuration that declares a leaf but no aggregate', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: { 'generate:prisma': { outputs: ['generated/**'] } },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate' must depend on 'generate:prisma'`,
      unextendedMessage(configPath),
    ]);
  });

  it('reports a configuration with no tasks at all', async ({ expect }) => {
    const { configPath, pkgDir, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: { generate: {} },
    });
    writeJson(pkgDir, 'turbo.json', { extends: ['//'] });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate' must depend on 'generate:prisma'`,
      `${configPath}: missing task 'generate:prisma'`,
      unextendedMessage(configPath),
    ]);
  });

  it('reports a leaf script with no task definition', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: { generate: { dependsOn: [extendsRoot, 'generate:prisma'] } },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: missing task 'generate:prisma'`,
    ]);
  });

  it('reports a leaf that would cache without restoring its output', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { inputs: ['schema.prisma'] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate:prisma' must declare outputs or cache: false`,
    ]);
  });

  it('treats an empty outputs array as no outputs', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: {
        'generate': { dependsOn: [extendsRoot, 'generate:prisma'] },
        'generate:prisma': { outputs: [] },
      },
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([
      `${configPath}: task 'generate:prisma' must declare outputs or cache: false`,
    ]);
  });

  it('reports unparseable package configurations', async ({ expect }) => {
    const { configPath, root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      tasks: { generate: {} },
    });
    writeFileSync(configPath, '{ not json');

    await expect(verifyTurbo(root)).resolves.toStrictEqual([`${configPath}: failed to parse`]);
  });

  it('ignores a script named in the ignored set', async ({ expect }) => {
    const { root } = await createGenerateProject({ scripts: ['generate:prisma'] });

    await expect(verifyTurbo(root, new Set(['generate:prisma']))).resolves.toStrictEqual([]);
  });

  it('skips packages without generate scripts', async ({ expect }) => {
    const { root } = await createGenerateProject({ scripts: [] });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([]);
  });

  it('skips single-package repos, which own no package configuration', async ({ expect }) => {
    const { root } = await createGenerateProject({
      scripts: ['generate:prisma'],
      singlePackage: true,
    });

    await expect(verifyTurbo(root)).resolves.toStrictEqual([]);
  });

  it('reports every unwired package in a multi-package workspace', async ({ expect }) => {
    const { root } = await createGenerateProject({ scripts: ['generate:prisma'] });
    const secondDir = path.join(root, 'packages', build.packageName());
    mkdirSync(secondDir, { recursive: true });
    writeJson(secondDir, 'package.json', {
      name: build.scopedPackageName(),
      scripts: { 'generate:paraglide': 'paraglide compile' },
    });

    const drift = await verifyTurbo(root);

    expect(drift).toHaveLength(2);
    expect(drift).toContain(
      `${path.join(secondDir, 'turbo.json')}: missing — ` +
      'add a package configuration defining generate:* tasks',
    );
  });
});

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import { runSync, syncCommand } from '#src/codegen/commands/sync.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import { mergePackageScripts, readJsonFile, writeJsonFile } from '#src/core/file-writer.js';
import { createLogger } from '#src/core/logger.js';
import { ManifestSchema } from '#src/core/manifest.js';
import { capabilities, leaves } from '#src/toolchains/index.js';
import {
  generatePackageScripts,
  generateRootScripts,
  generateTurboJson,
} from '#src/toolchains/turbo/config.js';
import {
  captureLogger,
  createHkOnlyProject,
  createTempDir,
  writeJson,
} from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

const silentSink = new Writable({
  write: (_chunk, _enc, cb) => {
    cb();
  },
});
const silentLogger = createLogger({ stderr: silentSink, stdout: silentSink });

interface ConsumerPackage {
  readonly basename: string;
  readonly dir: string;
  readonly name: string;
}

interface ConsumerProject {
  readonly app: ConsumerPackage;
  readonly lib: ConsumerPackage;
  readonly root: string;
}

const createConsumerProject = (): ConsumerProject => {
  const root = createTempDir();
  /* Every directory basename and unscoped manifest name is suffixed from one
     seed, so all six are distinct by construction. Independent builder calls
     could collide and let an assertion pass against the basename. */
  const seed = build.packageName();
  const appBasename = `${seed}-app-dir`;
  const appUnscoped = `${seed}-app-name`;
  const appName = `@${seed}-scope/${appUnscoped}`;
  const libBasename = `${seed}-lib-dir`;
  const libUnscoped = `${seed}-lib-name`;
  const libName = `@${seed}-scope/${libUnscoped}`;

  writeFileSync(
    path.join(root, 'pnpm-workspace.yaml'),
    "packages:\n  - 'packages/*'\n",
  );
  writeJson(root, 'package.json', {
    devDependencies: {
      '@gtbuchanan/cli': build.semverRange(),
      '@gtbuchanan/eslint-config': build.semverRange(),
      '@gtbuchanan/tsconfig': build.semverRange(),
      '@gtbuchanan/vitest-config': build.semverRange(),
      'turbo': build.semverRange(),
    },
    name: build.packageName(),
    private: true,
    scripts: { prepare: 'gtb prepare' },
  });

  const appDir = path.join(root, 'packages', appBasename);
  mkdirSync(path.join(appDir, 'src'), { recursive: true });
  mkdirSync(path.join(appDir, 'test'), { recursive: true });
  writeJson(appDir, 'package.json', {
    devDependencies: {
      '@gtbuchanan/eslint-config': build.semverRange(),
      '@gtbuchanan/tsconfig': build.semverRange(),
      '@gtbuchanan/vitest-config': build.semverRange(),
    },
    name: appName,
    publishConfig: { directory: build.publishDirectory() },
    version: build.semverVersion(),
  });
  writeFileSync(path.join(appDir, 'tsconfig.json'), '{}');
  writeFileSync(path.join(appDir, 'eslint.config.ts'), '');
  writeFileSync(path.join(appDir, 'vitest.config.ts'), '');

  const libDir = path.join(root, 'packages', libBasename);
  mkdirSync(path.join(libDir, 'src'), { recursive: true });
  writeJson(libDir, 'package.json', {
    devDependencies: {
      '@gtbuchanan/eslint-config': build.semverRange(),
      '@gtbuchanan/tsconfig': build.semverRange(),
    },
    name: libName,
    private: true,
    version: build.semverVersion(),
  });
  writeFileSync(path.join(libDir, 'tsconfig.json'), '{}');
  writeFileSync(path.join(libDir, 'eslint.config.ts'), '');

  return {
    app: { basename: appBasename, dir: appDir, name: appName },
    lib: { basename: libBasename, dir: libDir, name: libName },
    root,
  };
};

describe.concurrent('sync helpers', () => {
  it('generates turbo.json with correct tasks for consumer project', async ({ expect }) => {
    const { root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });

    const turboJson = generateTurboJson(turboContext(discovery));

    expect(Object.keys(turboJson.tasks)).toStrictEqual(
      expect.arrayContaining([
        'build',
        'build:ci',
        'check',
        'compile:ts',
        'lint:eslint',
        'pack:npm',
        'test:vitest:fast',
        'test:vitest:slow',
        'typecheck:ts',
      ]),
    );
  });

  it('generates per-package scripts with gtb task commands', async ({ expect }) => {
    const { app, root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });
    const appPkg = discovery.packages.find(pkg => pkg.dir === app.dir);

    const scripts = generatePackageScripts(leaves, appPkg!, discovery.cli);

    expect(scripts).toMatchObject({
      'compile:ts': 'gtb task compile:ts',
      'lint:eslint': 'gtb task lint:eslint',
      'test:vitest:fast': 'gtb task test:vitest:fast',
      'test:vitest:slow': 'gtb task test:vitest:slow',
      'typecheck:ts': 'gtb task typecheck:ts',
    });
  });

  it('generates fewer scripts for private package without tests', async ({ expect }) => {
    const { lib, root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });
    const libPkg = discovery.packages.find(pkg => pkg.dir === lib.dir);

    const scripts = generatePackageScripts(leaves, libPkg!, discovery.cli);

    expect(scripts).toHaveProperty('typecheck:ts');
    expect(scripts).toHaveProperty('lint:eslint');
    expect(scripts).not.toHaveProperty('compile:ts');
    expect(scripts).not.toHaveProperty('test:vitest:fast');
  });

  it('generates root convenience scripts', async ({ expect }) => {
    const { root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });

    const scripts = generateRootScripts(turboContext(discovery));

    expect(scripts).toMatchObject({
      pack: 'gtb turbo run pack',
      prepare: 'gtb prepare',
      verify: 'gtb verify',
    });
  });

  it('writes turbo.json and merges scripts end-to-end', async ({ expect }) => {
    const { root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });

    const turboPath = path.join(root, 'turbo.json');
    writeJsonFile(turboPath, generateTurboJson(turboContext(discovery)));

    expect(existsSync(turboPath)).toBe(true);

    const parsed: unknown = JSON.parse(readFileSync(turboPath, 'utf8'));

    expect(parsed).toHaveProperty('$schema');
    expect(parsed).toHaveProperty('tasks');
  });

  it('merges scripts without overwriting existing', async ({ expect }) => {
    const { root } = createConsumerProject();
    const discovery = await discoverWorkspace({ capabilities, cwd: root });
    const rootScripts = generateRootScripts(turboContext(discovery));

    const result = mergePackageScripts(
      path.join(root, 'package.json'),
      rootScripts,
      false,
    );

    expect(result.skipped).toContain('prepare');
    expect(result.added).toContain('pack');
  });
});

describe.concurrent(runSync, () => {
  it('writes turbo.json and scripts', async ({ expect }) => {
    const { app, root } = createConsumerProject();
    await runSync({ cwd: root, logger: silentLogger });

    expect(existsSync(path.join(root, 'turbo.json'))).toBe(true);

    const scripts: unknown = JSON.parse(
      readFileSync(path.join(app.dir, 'package.json'), 'utf8'),
    );

    expect(scripts).toHaveProperty('scripts.typecheck:ts');
  });

  it('points the self-hosted gtb shim at the discovered CLI', async ({ expect }) => {
    const root = createTempDir();
    writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      "packages:\n  - 'packages/*'\n  - 'tools/*'\n",
    );
    writeJson(root, 'package.json', {
      devDependencies: { '@gtbuchanan/cli': 'workspace:*', 'turbo': build.semverRange() },
    });
    const appDir = path.join(root, 'packages', 'app');
    const cliDir = path.join(root, 'tools', 'gtb');
    mkdirSync(appDir, { recursive: true });
    mkdirSync(cliDir, { recursive: true });
    writeJson(appDir, 'package.json', { name: build.scopedPackageName() });
    writeJson(cliDir, 'package.json', { name: '@gtbuchanan/cli' });

    await runSync({ cwd: root, logger: silentLogger });

    const manifest: unknown = JSON.parse(
      readFileSync(path.join(appDir, 'package.json'), 'utf8'),
    );

    expect(manifest).toHaveProperty(
      ['scripts', 'gtb'],
      'node ../../tools/gtb/bin/gtb.ts',
    );
  });

  /*
   * Skills consumed as `<root>/skills/<name>/SKILL.md` can't move into a
   * package, so a monorepo root carrying nothing but its config and `skills/`
   * is a real shape — and the one where root blindness went unreported,
   * since a task the expectation never generates is a task verify can't miss.
   */
  it('wires the root deploy:skills task when skills live at the root', async ({ expect }) => {
    const { root } = createConsumerProject();
    mkdirSync(path.join(root, 'skills'));

    await runSync({ cwd: root, logger: silentLogger });

    const turboJson: unknown = JSON.parse(readFileSync(path.join(root, 'turbo.json'), 'utf8'));
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

    expect(turboJson).toHaveProperty(['tasks', '//#deploy:skills']);
    expect(manifest).toHaveProperty(['scripts', 'deploy:skills'], 'gtb task deploy:skills');
  });

  it('writes the mise fragment only when the root has a mise.toml', async ({ expect }) => {
    const { root } = createConsumerProject();
    const tasksPath = path.join(root, '.config', 'mise', 'conf.d', 'gtb.toml');

    await runSync({ cwd: root, logger: silentLogger });

    expect(existsSync(tasksPath)).toBe(false);

    writeFileSync(path.join(root, 'mise.toml'), '[tools]\nnode = "24"\n');
    await runSync({ cwd: root, logger: silentLogger });

    expect(existsSync(tasksPath)).toBe(true);
    expect(readFileSync(tasksPath, 'utf8')).toContain('min_version');
  });

  /*
   * An hk-only adopter runs gtb from mise rather than a dependency, so its
   * workspace builds without turbo and owns whatever tsconfig it has.
   */
  it('writes only the mise fragment when the root does not depend on the CLI', async ({
    expect,
  }) => {
    const root = createHkOnlyProject();
    const manifestBefore = readFileSync(path.join(root, 'package.json'), 'utf8');

    await runSync({ cwd: root, logger: silentLogger });

    const written = readdirSync(root, { encoding: 'utf8', recursive: true });

    expect(new Set(written)).toStrictEqual(new Set([
      '.config',
      path.join('.config', 'mise'),
      path.join('.config', 'mise', 'conf.d'),
      path.join('.config', 'mise', 'conf.d', 'gtb.toml'),
      'hk.pkl',
      'mise.toml',
      'package.json',
    ]));
    expect(readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(manifestBefore);
  });

  it('force overwrites existing scripts', async ({ expect }) => {
    const { app, root } = createConsumerProject();
    await runSync({ cwd: root, logger: silentLogger });

    const appPkg = path.join(app.dir, 'package.json');
    const manifest = v.parse(ManifestSchema, readJsonFile(appPkg));
    const scripts = { ...manifest.scripts, 'typecheck:ts': 'custom-tsc' };
    writeJsonFile(appPkg, { ...manifest, scripts });

    await runSync({ cwd: root, force: true, logger: silentLogger });

    const result: unknown = JSON.parse(readFileSync(appPkg, 'utf8'));

    expect(result).toHaveProperty('scripts.typecheck:ts', 'gtb task typecheck:ts');
  });
});

describe.concurrent(syncCommand, () => {
  // A former scope such as `toolchains` would otherwise pass silently
  it('returns 1 and writes nothing when given a positional argument', async ({ expect }) => {
    const { root } = createConsumerProject();
    const { logger, err } = captureLogger();

    const code = await syncCommand({ cwd: root, positionals: ['toolchains'] }, logger);

    expect(code).toBe(1);
    expect(err()).toBe("gtb sync takes no arguments, but got 'toolchains'\n");
    expect(existsSync(path.join(root, 'turbo.json'))).toBe(false);
  });

  it('passes cwd from args through to runSync', async ({ expect }) => {
    const { root } = createConsumerProject();
    const { logger } = captureLogger();

    await syncCommand({ cwd: root }, logger);

    expect(existsSync(path.join(root, 'turbo.json'))).toBe(true);
  });

  it('passes force from args through to runSync', async ({ expect }) => {
    const { app, root } = createConsumerProject();
    const { logger } = captureLogger();
    await syncCommand({ cwd: root }, logger);

    const appPkg = path.join(app.dir, 'package.json');
    const manifest = v.parse(ManifestSchema, readJsonFile(appPkg));
    writeJsonFile(appPkg, {
      ...manifest,
      scripts: { ...manifest.scripts, 'typecheck:ts': 'custom-tsc' },
    });

    await syncCommand({ cwd: root, force: true }, logger);

    const result: unknown = JSON.parse(readFileSync(appPkg, 'utf8'));

    expect(result).toHaveProperty('scripts.typecheck:ts', 'gtb task typecheck:ts');
  });

  it('routes progress messages through the injected logger', async ({ expect }) => {
    const { root } = createConsumerProject();
    const { logger, out } = captureLogger();

    await syncCommand({ cwd: root }, logger);

    expect(out()).toContain(`wrote ${path.join(root, 'turbo.json')}`);
  });
});

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import { StringRecord } from '#src/core/schemas.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { planScripts } from '#src/toolchains/turbo/plan-scripts.js';
import { createTempDir, writeJson } from '#test/helpers.js';

interface Root {
  readonly manifestPath: string;
  readonly name: string;
  readonly root: string;
}

/**
 * A single-package root that lints with eslint-config, so its scripts include
 * `lint:eslint`.
 */
const createRoot = (
  scripts: Record<string, string> = {},
  hasCliDependency = true,
  hasTurboDependency = true,
): Root => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'linkWorkspacePackages: true\n');
  mkdirSync(path.join(root, 'src'));
  const name = build.scopedPackageName();
  writeJson(root, 'package.json', {
    devDependencies: {
      ...(hasCliDependency && { '@gtbuchanan/cli': build.semverRange() }),
      '@gtbuchanan/eslint-config': build.semverRange(),
      ...(hasTurboDependency && { turbo: build.semverRange() }),
    },
    name,
    scripts,
  });

  return { manifestPath: path.join(root, 'package.json'), name, root };
};

/**
 * A monorepo whose one package lints with eslint-config, so the root carries
 * the `check` alias unless it lints files of its own too.
 */
const createMonorepo = (
  scripts: Record<string, string> = {},
  isRootLinted = false,
): Root => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  const name = build.packageName();
  writeJson(root, 'package.json', {
    devDependencies: {
      '@gtbuchanan/cli': build.semverRange(),
      ...(isRootLinted && { '@gtbuchanan/eslint-config': build.semverRange() }),
      'turbo': build.semverRange(),
    },
    name,
    private: true,
    scripts,
  });
  const pkgDir = path.join(root, 'packages', build.packageName());
  mkdirSync(path.join(pkgDir, 'src'), { recursive: true });
  writeJson(pkgDir, 'package.json', {
    devDependencies: { '@gtbuchanan/eslint-config': build.semverRange() },
    name: build.scopedPackageName(),
  });

  return { manifestPath: path.join(root, 'package.json'), name, root };
};

const plan = async (
  root: string,
  options: Partial<Pick<PlanContext, 'force' | 'ignored'>> = {},
): Promise<readonly Finding[]> =>
  planScripts(createPlanContext(await discoverWorkspace({ capabilities, cwd: root }), options));

const ManifestSchema = v.looseObject({ name: v.string(), scripts: StringRecord });

const parseManifest = (content: string): v.InferOutput<typeof ManifestSchema> =>
  v.parse(ManifestSchema, JSON.parse(content));

const writeTo = (findings: readonly Finding[], filePath: string) => {
  const write = findings.find(finding => finding.kind === 'write' && finding.path === filePath);
  return write?.kind === 'write'
    ? { changes: write.changes, manifest: parseManifest(write.content) }
    : undefined;
};

describe.concurrent(planScripts, () => {
  it('adds a missing script and keeps the manifest\'s other content', async ({ expect }) => {
    const custom = build.packageName();
    const { manifestPath, name, root } = createRoot({ custom });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes).toContain("missing script 'lint:eslint'");
    expect(write?.manifest).toMatchObject({
      name,
      scripts: { custom, 'lint:eslint': 'gtb task lint:eslint' },
    });
  });

  it('keeps an existing script value without force', async ({ expect }) => {
    const custom = build.packageName();
    const { manifestPath, root } = createRoot({ 'lint:eslint': custom });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes).not.toContain("missing script 'lint:eslint'");
    expect(write?.manifest.scripts).toHaveProperty('lint:eslint', custom);
  });

  it('overwrites a differing script value with force', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'lint:eslint': build.packageName() });

    const write = writeTo(await plan(root, { force: true }), manifestPath);

    expect(write?.changes).toContain("script 'lint:eslint' should be 'gtb task lint:eslint'");
    expect(write?.manifest.scripts).toHaveProperty('lint:eslint', 'gtb task lint:eslint');
  });

  it('plans nothing once its writes are applied', async ({ expect }) => {
    const { manifestPath, root } = createRoot();
    const findings = await plan(root);
    for (const finding of findings) {
      if (finding.kind === 'write') {
        writeFileSync(finding.path, finding.content);
      }
    }

    expect(writeTo(findings, manifestPath)?.changes).toContain("missing script 'lint:eslint'");
    expect(writeTo(await plan(root, { force: true }), manifestPath)).toBeUndefined();
  });

  it('leaves an ignored script out', async ({ expect }) => {
    const { manifestPath, root } = createRoot();

    const write = writeTo(await plan(root, { ignored: new Set(['lint:eslint']) }), manifestPath);

    expect(write?.changes).not.toContain("missing script 'lint:eslint'");
    expect(write?.manifest.scripts).not.toHaveProperty('lint:eslint');
  });

  /*
   * The root has no Vitest config, so `test:vitest:fast` applies to nothing
   * there. A script left from when it did would still run.
   */
  it('removes a script running a leaf that no longer applies', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'test:vitest:fast': 'gtb task test:vitest:fast' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes)
      .toContain("script 'test:vitest:fast' runs a leaf that no longer applies");
    expect(write?.manifest.scripts).not.toHaveProperty('test:vitest:fast');
  });

  it('removes a leftover leaf script that passes arguments', async ({ expect }) => {
    const { manifestPath, root } = createRoot({
      'test:vitest:fast': 'gtb task test:vitest:fast --reporter=dot',
    });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('test:vitest:fast');
  });

  it('keeps a hand-written script under a leaf\'s name', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'test:vitest:fast': 'vitest run' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('test:vitest:fast', 'vitest run');
  });

  it('keeps a leaf script composed with another command', async ({ expect }) => {
    const composed = 'gtb task test:vitest:fast && echo done';
    const { manifestPath, root } = createRoot({ 'test:vitest:fast': composed });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('test:vitest:fast', composed);
  });

  it('keeps an ignored leftover leaf script', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'test:vitest:fast': 'gtb task test:vitest:fast' });

    const findings = await plan(root, { ignored: new Set(['test:vitest:fast']) });
    const write = writeTo(findings, manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('test:vitest:fast', 'gtb task test:vitest:fast');
  });

  it('requires the monorepo root\'s turbo aliases', async ({ expect }) => {
    const { manifestPath, root } = createMonorepo();

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes).toContain("missing script 'check'");
    expect(write?.manifest.scripts).toHaveProperty('check', 'gtb turbo run check');
  });

  it('removes the deploy:skills leaf script of a root with skills', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'deploy:skills': 'gtb task deploy:skills' });
    mkdirSync(path.join(root, 'skills', build.packageName()), { recursive: true });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('deploy:skills');
  });

  it('names a removed command\'s script among the changes', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ 'deploy:skills': 'gtb task deploy:skills' });
    mkdirSync(path.join(root, 'skills', build.packageName()), { recursive: true });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes).toContain("script 'deploy:skills' runs a command gtb no longer has");
  });

  it('removes the deploy:skills alias sync once wrote', async ({ expect }) => {
    const { manifestPath, root } = createMonorepo({
      'deploy:skills': 'gtb turbo run deploy:skills',
    });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('deploy:skills');
  });

  it('keeps a hand-written deploy:skills script', async ({ expect }) => {
    const deploy = build.packageName();
    const { manifestPath, root } = createRoot({ 'deploy:skills': deploy });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('deploy:skills', deploy);
  });

  it('removes the prepare script gtb no longer runs', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ prepare: 'gtb prepare' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('prepare');
  });

  it('keeps a hand-written prepare script', async ({ expect }) => {
    const prepare = build.packageName();
    const { manifestPath, root } = createRoot({ prepare });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('prepare', prepare);
  });

  it('removes a single-package root alias sync once wrote', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ check: 'gtb turbo run check' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('check');
  });

  it('names the removed alias among the changes', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ check: 'gtb turbo run check' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.changes)
      .toContain("script 'check' re-enters turbo from the task it aliases");
  });

  it('reports no problem for an alias sync removes', async ({ expect }) => {
    const { root } = createRoot({ check: 'gtb turbo run check' });

    const findings = await plan(root);

    expect(findings.filter(({ kind }) => kind === 'problem')).toStrictEqual([]);
  });

  it('keeps an ignored alias', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ check: 'gtb turbo run check' });

    const findings = await plan(root, { ignored: new Set(['check']) });
    const write = writeTo(findings, manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('check', 'gtb turbo run check');
  });

  /*
   * Before `gtb turbo` existed sync wrote bare `turbo run <name>`, and a repo
   * whose CLI source changed still holds the other source's prefix.
   */
  it.for(['turbo run check', 'pnpm run gtb turbo run check'])(
    'removes the earlier alias form %s',
    async (alias, { expect }) => {
      const { manifestPath, root } = createRoot({ check: alias });

      const write = writeTo(await plan(root), manifestPath);

      expect(write?.manifest.scripts).not.toHaveProperty('check');
    },
  );

  it('removes a monorepo root alias for an aggregate the root carries', async ({ expect }) => {
    const { manifestPath, root } = createMonorepo({ check: 'gtb turbo run check' }, true);

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).not.toHaveProperty('check');
  });

  it('reports a single-package root script shadowing a turbo aggregate', async ({ expect }) => {
    const { root } = createRoot({ check: 'turbo run check --continue' });

    const findings = await plan(root);

    expect(findings.filter(({ kind }) => kind === 'problem')).toStrictEqual([{
      kind: 'problem',
      message: `${root}: script 'check' shadows the turbo task of the same name — ` +
        "delete it and run 'gtb turbo run check' instead",
    }]);
  });

  it('keeps a hand-written script shadowing a turbo aggregate', async ({ expect }) => {
    const { manifestPath, root } = createRoot({ check: 'turbo run check --continue' });

    const write = writeTo(await plan(root), manifestPath);

    expect(write?.manifest.scripts).toHaveProperty('check', 'turbo run check --continue');
  });

  it('plans nothing in a repo that does not build with gtb', async ({ expect }) => {
    const { root } = createRoot({}, false);

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('plans nothing in a gtb build that does not depend on turbo', async ({ expect }) => {
    const { root } = createRoot({}, true, false);

    await expect(plan(root)).resolves.toStrictEqual([]);
  });
});

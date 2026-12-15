import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { type WorkspaceDiscovery, discoverWorkspace } from '#src/core/discovery.js';
import { jsonContent, sortKeysDeep } from '#src/core/file-writer.js';
import { UnknownRecord } from '#src/core/schemas.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { planTurbo } from '#src/toolchains/turbo/plan-config.js';
import { createTempDir, writeJson } from '#test/helpers.js';

interface Root {
  readonly root: string;
  readonly turboPath: string;
}

/**
 * A single-package root that lints with eslint-config, so its `turbo.json`
 * holds `lint:eslint`.
 */
const createRoot = (hasCliDependency = true, hasTurboDependency = true): Root => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'linkWorkspacePackages: true\n');
  mkdirSync(path.join(root, 'src'));
  writeJson(root, 'package.json', {
    devDependencies: {
      ...(hasCliDependency && { '@gtbuchanan/cli': build.semverRange() }),
      '@gtbuchanan/eslint-config': build.semverRange(),
      ...(hasTurboDependency && { turbo: build.semverRange() }),
    },
    name: build.scopedPackageName(),
  });

  return { root, turboPath: path.join(root, 'turbo.json') };
};

/*
 * Discovers `root` with cargo reporting no crates, since what it reports
 * doesn't reach these findings and running it would spawn cargo per test.
 */
const discoverWithoutCargo = async (root: string): Promise<WorkspaceDiscovery> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });
  const noCrates: CargoMetadata = { crates: [], kind: 'resolved', targetDirectory: root };
  const probes = new Map([[cargoMetadata, noCrates]]);

  return { ...discovery, root: { ...discovery.root, probes } };
};

const plan = async (
  root: string,
  options: Partial<Pick<PlanContext, 'force' | 'ignored'>> = {},
): Promise<readonly Finding[]> =>
  planTurbo(createPlanContext(await discoverWithoutCargo(root), options));

const TurboSchema = v.looseObject({ tasks: UnknownRecord });

const applyWrites = (findings: readonly Finding[]): void => {
  for (const finding of findings) {
    if (finding.kind === 'write') {
      writeFileSync(finding.path, finding.content);
    }
  }
};

const changesTo = (findings: readonly Finding[], filePath: string) =>
  findings.flatMap(finding => (finding.kind === 'write' && finding.path === filePath
    ? finding.changes
    : []));

/**
 * The synced `turbo.json` with `edit` applied to its tasks.
 */
const editTasks = async (
  root: Root,
  edit: (tasks: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> => {
  applyWrites(await plan(root.root));
  const text = readFileSync(root.turboPath, 'utf8');
  const turbo = v.parse(TurboSchema, JSON.parse(text));
  const edited = sortKeysDeep({ ...turbo, tasks: edit(turbo.tasks) });
  writeFileSync(root.turboPath, jsonContent(edited));
};

describe.concurrent(planTurbo, () => {
  it('writes turbo.json when it is missing', async ({ expect }) => {
    const { root, turboPath } = createRoot();

    expect(changesTo(await plan(root), turboPath)).toStrictEqual(['missing']);
  });

  it('plans nothing once its write is applied', async ({ expect }) => {
    const { root, turboPath } = createRoot();
    const findings = await plan(root);
    applyWrites(findings);

    expect(changesTo(findings, turboPath)).toStrictEqual(['missing']);
    expect(changesTo(await plan(root), turboPath)).toStrictEqual([]);
  });

  it('names a task the file lacks', async ({ expect }) => {
    const repo = createRoot();
    await editTasks(repo, ({ 'lint:eslint': _removed, ...rest }) => rest);

    expect(changesTo(await plan(repo.root), repo.turboPath)).toStrictEqual([
      "missing task 'lint:eslint'",
    ]);
  });

  it('rewrites a hand edit to a generated task', async ({ expect }) => {
    const repo = createRoot();
    await editTasks(repo, tasks => ({ ...tasks, 'lint:eslint': { cache: false } }));

    expect(changesTo(await plan(repo.root), repo.turboPath)).toStrictEqual(['out of date']);
  });

  it('leaves an ignored task as the file has it', async ({ expect }) => {
    const repo = createRoot();
    await editTasks(repo, ({ 'lint:eslint': _removed, ...rest }) => rest);

    const findings = await plan(repo.root, { ignored: new Set(['lint:eslint']) });

    expect(changesTo(findings, repo.turboPath)).toStrictEqual([]);
  });

  it('reports a package whose generate scripts have no package configuration', async ({
    expect,
  }) => {
    const root = createTempDir();
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeJson(root, 'package.json', {
      devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
      name: build.packageName(),
      private: true,
    });
    const pkgDir = path.join(root, 'packages', build.packageName());
    mkdirSync(pkgDir, { recursive: true });
    writeJson(pkgDir, 'package.json', {
      name: build.scopedPackageName(),
      scripts: { 'generate:prisma': 'prisma generate' },
    });

    const findings = await plan(root);

    expect(findings.filter(({ kind }) => kind === 'problem')).toStrictEqual([{
      kind: 'problem',
      message: `${path.join(pkgDir, 'turbo.json')}: missing — add a package configuration ` +
        'defining generate:* tasks',
    }]);
  });

  it('plans nothing in a repo that does not build with gtb', async ({ expect }) => {
    const { root } = createRoot(false);

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('plans nothing in a gtb build that does not depend on turbo', async ({ expect }) => {
    const { root } = createRoot(true, false);

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('reports a turbo.json left in a gtb build without turbo', async ({ expect }) => {
    const { root, turboPath } = createRoot(true, false);
    writeFileSync(turboPath, '{}\n');

    await expect(plan(root)).resolves.toStrictEqual([{
      kind: 'problem',
      message: `${root}: turbo.json is gtb's, but the root doesn't depend on turbo — ` +
        'add turbo to its devDependencies, or delete turbo.json',
    }]);
  });
});

const writeCargoWorkspace = (root: string): void => {
  const name = build.packageName();
  writeFileSync(
    path.join(root, 'Cargo.toml'),
    `[workspace]\nmembers = ["crates/*"]\n\n[workspace.metadata]\nname = "${name}"\n`,
  );
};

const problemsOf = (findings: readonly Finding[]): readonly string[] =>
  findings.filter(finding => finding.kind === 'problem').map(finding => finding.message);

/*
 * turbo treats a repository as a monorepo once it discovers packages
 * beyond the JavaScript workspace, so a single-package root's own tasks,
 * keyed as package tasks, would resolve to those packages instead.
 */
describe.concurrent('planTurbo (monorepo future flags)', () => {
  it('reports a single-package root with tasks of its own', async ({ expect }) => {
    const { root } = createRoot();
    writeCargoWorkspace(root);

    const findings = await plan(root);

    expect(problemsOf(findings)).toStrictEqual([expect.stringContaining('pnpm-workspace.yaml')]);
  });

  // An ignored task the file lacks stays absent, so the root keeps no leaf to lose
  it('reports nothing where every root leaf is ignored and absent', async ({ expect }) => {
    const { root } = createRoot();
    writeCargoWorkspace(root);

    const findings = await plan(root, { ignored: new Set(['lint:eslint']) });

    expect(problemsOf(findings)).toStrictEqual([]);
  });

  it('reports nothing for a single-package root with no tasks of its own', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', {
      devDependencies: { '@gtbuchanan/cli': build.semverRange(), 'turbo': build.semverRange() },
      name: build.scopedPackageName(),
    });
    writeCargoWorkspace(root);

    expect(problemsOf(await plan(root))).toStrictEqual([]);
  });
});

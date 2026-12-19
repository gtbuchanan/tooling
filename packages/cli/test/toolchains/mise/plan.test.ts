import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { parse as parseToml } from 'smol-toml';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { discoverWorkspace } from '#src/core/discovery.js';
import type { Finding } from '#src/tasks/toolchain.js';
import { capabilities } from '#src/toolchains/index.js';
import { planMiseFragment } from '#src/toolchains/mise/plan.js';
import { type MiseTasks, miseTasks } from '#src/toolchains/mise/tasks.js';
import { createTempDir, writeJson } from '#test/helpers.js';

interface RepoOptions {
  readonly dependsOnCli?: boolean;
  /**
   * Whether the root depends on turbo and lints a source directory, so turbo
   * declares the aggregates gtb mirrors in mise.
   */
  readonly isTurboBuild?: boolean;
  /**
   * Whether the root lints a source directory, so `lint:eslint` applies.
   * Implied by `isTurboBuild`.
   */
  readonly lints?: boolean;
  readonly miseConfig?: string;
  /**
   * Whether the root defines a `generate:a` script.
   */
  readonly generates?: boolean;
}

interface Repo {
  readonly fragmentPath: string;
  readonly root: string;
}

const devDependencies = (
  { dependsOnCli, isTurboBuild, lints }: Required<Omit<RepoOptions, 'generates' | 'miseConfig'>>,
): Record<string, string> => ({
  ...(dependsOnCli && { '@gtbuchanan/cli': build.semverRange() }),
  ...(lints && { '@gtbuchanan/eslint-config': build.semverRange() }),
  ...(isTurboBuild && { turbo: build.semverRange() }),
});

/**
 * A root configuring hk and a `mise.toml`, unless `miseConfig` names none.
 */
const createRepo = ({
  dependsOnCli = true,
  generates = false,
  isTurboBuild = false,
  lints = isTurboBuild,
  miseConfig = 'mise.toml',
}: RepoOptions = {}): Repo => {
  const root = createTempDir();
  writeJson(root, 'package.json', {
    devDependencies: devDependencies({ dependsOnCli, isTurboBuild, lints }),
    name: build.packageName(),
    private: true,
    ...(generates && { scripts: { 'generate:a': 'node generate.js' } }),
  });
  if (lints) {
    mkdirSync(path.join(root, 'src'));
  }
  writeFileSync(path.join(root, 'hk.pkl'), '');
  // pnpm installed the CLI, which decides how the tasks run it
  writeFileSync(path.join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  if (miseConfig !== '') {
    mkdirSync(path.dirname(path.join(root, miseConfig)), { recursive: true });
    writeFileSync(path.join(root, miseConfig), '[tools]\nnode = "24"\n');
  }

  return { fragmentPath: path.join(root, '.config', 'mise', 'conf.d', 'gtb.toml'), root };
};

const hashContents = 'task.source_freshness_hash_contents = true';

const resolvedTasks = (...names: readonly string[]): MiseTasks =>
  ({ kind: 'resolved', tasks: names.map(name => ({ aliases: [], name, source: 'mise.toml' })) });

/*
 * Plans `root` with the mise task probe reporting `tasks`, since running mise
 * would make these findings depend on the machine.
 */
const plan = async (
  root: string,
  tasks: MiseTasks = resolvedTasks(),
): Promise<readonly Finding[]> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });
  const probes = new Map([...discovery.root.probes, [miseTasks, tasks]]);

  return planMiseFragment(createPlanContext({ ...discovery, root: { ...discovery.root, probes } }));
};

const NamesSchema = v.array(v.string());

const TaskSchema = v.looseObject({
  depends: v.optional(NamesSchema),
  depends_post: v.optional(NamesSchema),
  run: v.optional(v.string()),
});

const FragmentSchema = v.object({ tasks: v.record(v.string(), TaskSchema) });

// Each task's command, keyed by task name
const runsOf = (content: string): Record<string, string | undefined> => {
  const { tasks } = v.parse(FragmentSchema, parseToml(content));
  return Object.fromEntries(Object.entries(tasks).map(([name, { run }]) => [name, run]));
};

// Each task's `key` dependencies, keyed by task name, from the fragment the findings write
const dependsOf = (
  findings: readonly Finding[],
  key: 'depends' | 'depends_post' = 'depends',
): Record<string, readonly string[] | undefined> =>
  Object.fromEntries(findings.flatMap(finding => (finding.kind === 'write'
    ? Object.entries(v.parse(FragmentSchema, parseToml(finding.content)).tasks)
        .map(([name, task]) => [name, task[key]])
    : [])));

const parsedWrites = (findings: readonly Finding[]) =>
  findings.map(finding => (finding.kind === 'write'
    ? { changes: finding.changes, path: finding.path, runs: runsOf(finding.content) }
    : finding));

describe.concurrent(planMiseFragment, () => {
  it('writes the hk tasks into conf.d when the file is missing', async ({ expect }) => {
    const { fragmentPath, root } = createRepo();

    expect(parsedWrites(await plan(root))).toStrictEqual([{
      changes: ['missing'],
      path: fragmentPath,
      runs: { 'hk:all': 'pnpm exec gtb hk all', 'hk:base': 'pnpm exec gtb hk base' },
    }]);
  });

  it('writes the hk tasks beside a mise config under .config', async ({ expect }) => {
    const { fragmentPath, root } = createRepo({ miseConfig: '.config/mise.toml' });

    const findings = await plan(root);

    expect(findings.map(finding => finding.kind === 'write' && finding.path))
      .toStrictEqual([fragmentPath]);
  });

  it('rewrites a hand-edited tasks file', async ({ expect }) => {
    const { fragmentPath, root } = createRepo();
    mkdirSync(path.dirname(fragmentPath), { recursive: true });
    writeFileSync(fragmentPath, '[tasks."hk:all"]\nrun = "hk check --all"\n');

    expect(parsedWrites(await plan(root))).toStrictEqual([{
      changes: ['out of date'],
      path: fragmentPath,
      runs: { 'hk:all': 'pnpm exec gtb hk all', 'hk:base': 'pnpm exec gtb hk base' },
    }]);
  });

  it('plans nothing once its write is applied', async ({ expect }) => {
    const { fragmentPath, root } = createRepo();
    const findings = await plan(root);
    for (const finding of findings) {
      if (finding.kind !== 'write') {
        continue;
      }
      mkdirSync(path.dirname(finding.path), { recursive: true });
      writeFileSync(finding.path, finding.content);
    }

    expect(existsSync(fragmentPath)).toBe(true);
    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('mirrors the aggregates turbo declares as mise tasks', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).toHaveProperty(['runs', 'check'], 'pnpm exec gtb turbo run check');
  });

  it('leaves out only the aggregates the repository defines itself', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });

    const [write] = parsedWrites(await plan(root, resolvedTasks('check')));

    expect(write).not.toHaveProperty(['runs', 'check']);
    expect(write).toHaveProperty(['runs', 'build'], 'pnpm exec gtb turbo run build');
  });

  it('leaves out an aggregate the repository runs by an alias', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });
    const aliased: MiseTasks = {
      kind: 'resolved',
      tasks: [{ aliases: ['check'], name: build.packageName(), source: 'mise.toml' }],
    };

    const [write] = parsedWrites(await plan(root, aliased));

    expect(write).not.toHaveProperty(['runs', 'check']);
  });

  it('runs the repository\'s tasks after turbo in a turbo build', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });

    const findings = await plan(root, resolvedTasks('test:bats:fast'));

    expect(dependsOf(findings, 'depends_post')).toHaveProperty('check', ['test:*:fast']);
  });

  // A repository without turbo gets the aggregates its own tasks fill
  it('generates the aggregates the repository fills without turbo', async ({ expect }) => {
    const { root } = createRepo();

    const findings = await plan(root, resolvedTasks('test:bats:slow'));

    expect(dependsOf(findings)).toHaveProperty('test:slow', ['test:*:slow']);
  });

  // A glob matching no task fails the run, so verify reports the fragment stale
  it('rewrites the fragment once a member task is gone', async ({ expect }) => {
    const { fragmentPath, root } = createRepo();
    const [write] = await plan(root, resolvedTasks('lint:x'));
    mkdirSync(path.dirname(fragmentPath), { recursive: true });
    writeFileSync(fragmentPath, write?.kind === 'write' ? write.content : '');

    const findings = await plan(root);

    expect(findings).toStrictEqual([expect.objectContaining({ changes: ['out of date'] })]);
  });

  it('runs gtb\'s leaves as mise tasks without turbo', async ({ expect }) => {
    const { root } = createRepo({ lints: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).toHaveProperty(['runs', 'lint:eslint'], 'pnpm exec gtb task lint:eslint');
  });

  it('collects gtb\'s leaves into the aggregates without turbo', async ({ expect }) => {
    const { root } = createRepo({ lints: true });

    const findings = await plan(root);

    expect(dependsOf(findings)).toHaveProperty('check', ['lint:*']);
  });

  it('leaves out a leaf the repository defines itself', async ({ expect }) => {
    const { root } = createRepo({ lints: true });

    const [write] = parsedWrites(await plan(root, resolvedTasks('lint:eslint')));

    expect(write).not.toHaveProperty(['runs', 'lint:eslint']);
  });

  it('leaves out a leaf the repository runs by an alias', async ({ expect }) => {
    const { root } = createRepo({ lints: true });
    const tasks: MiseTasks = {
      kind: 'resolved',
      tasks: [{ aliases: ['lint:eslint'], name: build.packageName(), source: 'mise.toml' }],
    };

    const [write] = parsedWrites(await plan(root, tasks));

    expect(write).not.toHaveProperty(['runs', 'lint:eslint']);
  });

  it('hashes source contents where gtb\'s leaves run without turbo', async ({ expect }) => {
    const { root } = createRepo({ lints: true });

    const [write] = await plan(root);

    expect(write).toHaveProperty('content', expect.stringContaining(hashContents));
  });

  it('renders no leaves in a turbo build', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).not.toHaveProperty(['runs', 'lint:eslint']);
  });

  it('runs the repository\'s generate scripts without turbo', async ({ expect }) => {
    const { root } = createRepo({ generates: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).toHaveProperty(['runs', 'generate:a'], 'pnpm run generate:a');
  });

  it('runs gtb\'s leaves after the generate scripts without turbo', async ({ expect }) => {
    const { root } = createRepo({ generates: true, lints: true });

    const findings = await plan(root);

    expect(dependsOf(findings)['lint:eslint']).toContain('generate');
  });

  it('renders no generate scripts in a turbo build', async ({ expect }) => {
    const { root } = createRepo({ generates: true, isTurboBuild: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).not.toHaveProperty(['runs', 'generate:a']);
  });

  // The repository's own turbo build runs whatever it wants run
  it('renders no leaves where the repository builds with turbo without gtb', async ({ expect }) => {
    const { root } = createRepo({ dependsOnCli: false, isTurboBuild: true });

    const [write] = parsedWrites(await plan(root));

    expect(write).not.toHaveProperty(['runs', 'lint:eslint']);
  });

  // gtb renders a monorepo's tasks only through turbo
  it('renders no leaves in a monorepo without turbo', async ({ expect }) => {
    const { root } = createRepo();
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    const pkgDir = path.join(root, 'packages', build.packageName());
    mkdirSync(path.join(pkgDir, 'src'), { recursive: true });
    writeJson(pkgDir, 'package.json', {
      devDependencies: { '@gtbuchanan/eslint-config': build.semverRange() },
      name: build.scopedPackageName(),
    });

    const [write] = parsedWrites(await plan(root));

    expect(write).not.toHaveProperty(['runs', 'lint:eslint']);
  });

  it('reports a repository task named like a task turbo declares', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });

    const findings = await plan(root, resolvedTasks('lint:eslint'));

    expect(findings).toContainEqual({
      kind: 'problem',
      message: `${root}: the mise task lint:eslint shares its name with a turbo task, so ` +
        'the mise aggregates would run both — rename the mise task',
    });
  });

  // Nothing here can compute the fragment CI writes, so this machine checks none of it
  it('plans nothing where mise is unavailable', async ({ expect }) => {
    const { root } = createRepo();
    const unavailable: MiseTasks = { kind: 'unavailable', message: build.packageName() };

    await expect(plan(root, unavailable)).resolves.toStrictEqual([]);
  });

  it('reports mise tasks it cannot read and mirrors no aggregate', async ({ expect }) => {
    const { root } = createRepo({ isTurboBuild: true });
    const failure: MiseTasks = { kind: 'failed', message: build.packageName() };

    const findings = parsedWrites(await plan(root, failure));

    expect(findings).toStrictEqual([
      expect.objectContaining({
        runs: { 'hk:all': 'pnpm exec gtb hk all', 'hk:base': 'pnpm exec gtb hk base' },
      }),
      {
        kind: 'problem',
        message: `${root}: gtb generates no mise aggregates or leaf tasks until it can read the ` +
          `repository's own mise tasks — ${failure.message}`,
      },
    ]);
  });

  it('runs a bare gtb in a repo that does not depend on the CLI', async ({ expect }) => {
    const { fragmentPath, root } = createRepo({ dependsOnCli: false });

    expect(parsedWrites(await plan(root))).toStrictEqual([{
      changes: ['missing'],
      path: fragmentPath,
      runs: { 'hk:all': 'gtb hk all', 'hk:base': 'gtb hk base' },
    }]);
  });

  /*
   * While a config still includes it, the old file's tasks take precedence
   * over conf.d's, so the repository would keep running the stale commands.
   */
  it('reports a leftover mise.tasks.toml', async ({ expect }) => {
    const { root } = createRepo();
    const legacyPath = path.join(root, 'mise.tasks.toml');
    writeFileSync(legacyPath, '["hk:all"]\nrun = "gtb hk all"\n');

    const findings = await plan(root);

    expect(findings.filter(({ kind }) => kind === 'problem')).toStrictEqual([{
      kind: 'problem',
      message: `${legacyPath}: gtb now writes the hk tasks to .config/mise/conf.d/gtb.toml ` +
        '— delete this file and its [task_config] includes entry',
    }]);
  });

  it('reports a directory where the tasks file belongs', async ({ expect }) => {
    const { fragmentPath, root } = createRepo();
    mkdirSync(fragmentPath, { recursive: true });

    await expect(plan(root)).resolves.toStrictEqual([{
      kind: 'problem',
      message: `${fragmentPath}: not a file — remove it so gtb sync can write the mise fragment`,
    }]);
  });

  it('plans nothing in a repo without a mise config', async ({ expect }) => {
    const { root } = createRepo({ miseConfig: '' });

    await expect(plan(root)).resolves.toStrictEqual([]);
  });

  it('plans nothing in a repo with a mise lockfile but no config', async ({ expect }) => {
    const { root } = createRepo({ miseConfig: '' });
    writeFileSync(path.join(root, 'mise.lock'), '');

    await expect(plan(root)).resolves.toStrictEqual([]);
  });
});

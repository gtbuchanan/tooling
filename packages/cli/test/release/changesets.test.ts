import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { Execute } from '#src/core/process.js';
import { applyChangesets, checkChangesetStatus } from '#src/release/changesets.js';
import { captureLogger, createTempDir, writeJson } from '#test/helpers.js';
import {
  commitAll,
  initRepo,
  readHeadIntoIndex,
  updateRef,
} from '#test/release/commands/fixtures.js';

interface ChangesetWorkspace {
  readonly name: string;
  readonly pkgDir: string;
  readonly root: string;
}

interface WorkspaceOptions {
  readonly config?: Readonly<Record<string, unknown>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly name?: string;
  readonly private?: boolean;
}

// A pnpm workspace holding one package at 1.0.0, with no changelog generator unless asked
const createWorkspace = (options: WorkspaceOptions = {}): ChangesetWorkspace => {
  const root = createTempDir();
  const name = options.name ?? build.packageName();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  writeJson(root, 'package.json', { name: build.packageName(), private: true, version: '0.0.0' });
  const pkgDir = path.join(root, 'packages', name);
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', {
    ...(options.dependencies !== undefined && { dependencies: options.dependencies }),
    name,
    ...(options.private === true && { private: true }),
    version: '1.0.0',
  });
  mkdirSync(path.join(root, '.changeset'), { recursive: true });
  writeJson(path.join(root, '.changeset'), 'config.json', {
    changelog: false,
    ...options.config,
  });

  return { name, pkgDir, root };
};

// A second package depending on the first, at the version the first holds
const addDependent = (workspace: ChangesetWorkspace): string => {
  const name = build.packageName();
  const pkgDir = path.join(workspace.root, 'packages', name);
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', {
    dependencies: { [workspace.name]: '1.0.0' },
    name,
    version: '1.0.0',
  });

  return name;
};

// The pending changeset `fix`, releasing each package at its bump type
const writeChangeset = (root: string, releases: Readonly<Record<string, string>>): void => {
  const frontmatter = Object.entries(releases).map(([name, type]) => `'${name}': ${type}`);
  writeFileSync(
    path.join(root, '.changeset', 'fix.md'),
    `---\n${frontmatter.join('\n')}\n---\n\nFix a thing\n`,
  );
};

const readVersion = (pkgDir: string): unknown =>
  (JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as { version?: unknown })
    .version;

// These workspaces hold no Cargo workspace, so running any command fails the test
const noCommands: Execute = command =>
  Promise.reject(new Error(`unexpected command: ${command}`));

const applyQuietly = (root: string): Promise<void> =>
  applyChangesets(root, captureLogger().logger, noCommands);

// Each status check diffs against the `base` branch its fixture commits
const checkQuietly = (root: string): Promise<void> =>
  checkChangesetStatus(root, 'base', captureLogger().logger, noCommands);

describe.concurrent(applyChangesets, () => {
  it('bumps the version a changeset releases', async ({ expect }) => {
    const workspace = createWorkspace();
    writeChangeset(workspace.root, { [workspace.name]: 'minor' });

    await applyQuietly(workspace.root);

    expect(readVersion(workspace.pkgDir)).toBe('1.1.0');
  });

  it('consumes the changeset it applied', async ({ expect }) => {
    const workspace = createWorkspace();
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });

    await applyQuietly(workspace.root);

    expect(existsSync(path.join(workspace.root, '.changeset', 'fix.md'))).toBe(false);
  });

  it('resolves the changelog generator from the changesets directory', async ({ expect }) => {
    const workspace = createWorkspace({ config: { changelog: './changelog.mjs' } });
    writeFileSync(
      path.join(workspace.root, '.changeset', 'changelog.mjs'),
      'export default {\n' +
      '  getDependencyReleaseLine: () => "",\n' +
      '  getReleaseLine: () => "- from the local generator",\n' +
      '};\n',
    );
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });

    await applyQuietly(workspace.root);

    expect(readFileSync(path.join(workspace.pkgDir, 'CHANGELOG.md'), 'utf8'))
      .toContain('- from the local generator');
  });

  it('reports what the config warns about', async ({ expect }) => {
    const missing = build.packageName();
    const workspace = createWorkspace({ config: { fixed: [[missing]] } });
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });
    const captured = captureLogger();

    await applyChangesets(workspace.root, captured.logger, noCommands);

    expect(captured.err()).toContain(missing);
  });

  it('throws when there are no changesets', async ({ expect }) => {
    const workspace = createWorkspace();

    await expect(applyQuietly(workspace.root)).rejects.toThrow(/no unreleased changesets/iv);
  });

  it('throws when the config is invalid', async ({ expect }) => {
    const workspace = createWorkspace({ config: { access: 'everyone' } });
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });

    await expect(applyQuietly(workspace.root)).rejects.toThrow(/access/v);
  });

  it('throws when a released package depends on an unversioned private one', async ({ expect }) => {
    const workspace = createWorkspace({
      config: { privatePackages: { tag: false, version: false } },
      private: true,
    });
    const dependent = addDependent(workspace);
    writeChangeset(workspace.root, { [dependent]: 'patch' });

    await expect(applyQuietly(workspace.root))
      .rejects.toThrow(/Invalid tree/v);
  });

  it('refuses a config that asks changesets to commit', async ({ expect }) => {
    const workspace = createWorkspace({ config: { commit: true } });
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });

    await expect(applyQuietly(workspace.root)).rejects.toThrow(/sets commit/v);
  });
});

interface ChangedWorkspace extends ChangesetWorkspace {
  readonly base: string;
}

// A workspace committed as `base`, then its package edited, to be committed onto it
const createChangedWorkspace = async (): Promise<ChangedWorkspace> => {
  const workspace = createWorkspace();
  await initRepo(workspace.root);
  const base = await commitAll(workspace.root);
  await updateRef(workspace.root, 'refs/heads/base', base);
  writeFileSync(path.join(workspace.pkgDir, 'index.js'), 'export {};\n');

  return { ...workspace, base };
};

const commitHead = async ({ base, root }: ChangedWorkspace): Promise<void> => {
  await updateRef(root, 'HEAD', await commitAll(root, base));
  await readHeadIntoIndex(root);
};

describe.concurrent(checkChangesetStatus, () => {
  it('passes when a changeset covers a changed package', async ({ expect }) => {
    const workspace = await createChangedWorkspace();
    writeChangeset(workspace.root, { [workspace.name]: 'patch' });
    await commitHead(workspace);

    await expect(checkQuietly(workspace.root)).resolves.toBeUndefined();
  });

  it('throws when a package changed with no changeset', async ({ expect }) => {
    const workspace = await createChangedWorkspace();
    await commitHead(workspace);

    await expect(checkQuietly(workspace.root))
      .rejects.toThrow(/no changesets were found/v);
  });

  it('passes when only an ignored package changed', async ({ expect }) => {
    const workspace = await createChangedWorkspace();
    writeJson(path.join(workspace.root, '.changeset'), 'config.json', {
      changelog: false,
      ignore: [workspace.name],
    });
    await commitHead(workspace);

    await expect(checkQuietly(workspace.root)).resolves.toBeUndefined();
  });
});

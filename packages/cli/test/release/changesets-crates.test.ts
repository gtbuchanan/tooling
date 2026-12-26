import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { applyChangesets, checkChangesetStatus } from '#src/release/changesets.js';
import { captureLogger } from '#test/helpers.js';
import {
  type CrateWorkspace,
  crateDir,
  createCrateWorkspace,
  readManifest,
  writeChangeset,
} from '#test/release/changeset-crate-fixtures.js';
import {
  commitAll,
  initRepo,
  readHeadIntoIndex,
  updateRef,
} from '#test/release/commands/fixtures.js';

const applyQuietly = (workspace: CrateWorkspace): Promise<void> =>
  applyChangesets(workspace.root, captureLogger().logger, workspace.execute);

const versionOf = (root: string, name: string): unknown =>
  (readManifest(root, name)['package'] as Record<string, unknown>)['version'];

const readNpmVersion = (root: string, name: string): unknown => {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(root, 'packages', name, 'package.json'), 'utf8'),
  );

  return typeof manifest === 'object' && manifest !== null && 'version' in manifest
    ? manifest.version
    : undefined;
};

const dependencyOf = (
  manifest: Record<string, unknown>,
  table: string,
  key: string,
): unknown => (manifest[table] as Record<string, unknown>)[key];

describe.concurrent('applyChangesets over a Cargo workspace', () => {
  it('bumps the version a changeset releases to a crate', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ name }] });
    writeChangeset(workspace.root, { [name]: 'minor' });

    await applyQuietly(workspace);

    expect(versionOf(workspace.root, name)).toBe('0.2.0');
  });

  it("writes the crate's changelog entry", async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({
      config: { changelog: './changelog.mjs' },
      crates: [{ name }],
    });
    writeFileSync(
      path.join(workspace.root, '.changeset', 'changelog.mjs'),
      'export default {\n' +
      '  getDependencyReleaseLine: () => "",\n' +
      '  getReleaseLine: () => "- from the local generator",\n' +
      '};\n',
    );
    writeChangeset(workspace.root, { [name]: 'patch' });

    await applyQuietly(workspace);

    const changelog = path.join(crateDir(workspace.root, name), 'CHANGELOG.md');

    expect(readFileSync(changelog, 'utf8')).toContain('- from the local generator');
  });

  it("updates a dependent's requirement on a released crate", async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        { dependencies: [{ name: released, requirement: '0.1.0' }], name: dependent },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'minor' });

    await applyQuietly(workspace);

    expect(dependencyOf(readManifest(workspace.root, dependent), 'dependencies', released))
      .toHaveProperty('version', '0.2.0');
  });

  it("keeps an exact requirement's operator", async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        { dependencies: [{ name: released, requirement: '=0.1.0' }], name: dependent },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'patch' });

    await applyQuietly(workspace);

    expect(dependencyOf(readManifest(workspace.root, dependent), 'dependencies', released))
      .toHaveProperty('version', '=0.1.1');
  });

  it('releases a dependent whose exact requirement the release leaves', async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        { dependencies: [{ name: released, requirement: '=0.1.0' }], name: dependent },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'patch' });

    await applyQuietly(workspace);

    expect(versionOf(workspace.root, dependent)).toBe('0.1.1');
  });

  it('updates the requirement under the key a dependent renames it to', async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const rename = `${released}-renamed`;
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        { dependencies: [{ name: released, rename, requirement: '0.1.0' }], name: dependent },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'minor' });

    await applyQuietly(workspace);

    expect(dependencyOf(readManifest(workspace.root, dependent), 'dependencies', rename))
      .toHaveProperty('version', '0.2.0');
  });

  it("updates a dev-dependency's requirement", async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        {
          dependencies: [{ kind: 'dev', name: released, requirement: '0.1.0' }],
          name: dependent,
        },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'minor' });

    await applyQuietly(workspace);

    expect(dependencyOf(readManifest(workspace.root, dependent), 'dev-dependencies', released))
      .toHaveProperty('version', '0.2.0');
  });

  it('updates the workspace requirement a dependent inherits', async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        {
          dependencies: [{ name: released, requirement: '0.1.0', shape: 'inherited' }],
          name: dependent,
        },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'minor' });

    await applyQuietly(workspace);

    expect(readManifest(workspace.root))
      .toHaveProperty(['workspace', 'dependencies', released, 'version'], '0.2.0');
  });

  it('updates the lockfile once a crate is released', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ name }] });
    writeChangeset(workspace.root, { [name]: 'patch' });

    await applyQuietly(workspace);

    expect(workspace.cargoCalls()).toContainEqual(['update', '--workspace']);
  });

  it('leaves the lockfile alone where no crate is released', async ({ expect }) => {
    const npmPackage = build.packageName();
    const workspace = createCrateWorkspace({
      crates: [{ name: build.packageName() }],
      npmPackage,
    });
    writeChangeset(workspace.root, { [npmPackage]: 'patch' });

    await applyQuietly(workspace);

    expect(workspace.cargoCalls()).not.toContainEqual(['update', '--workspace']);
  });

  it('leaves a publish = false crate alone where private packages are unversioned', async ({
    expect,
  }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({
      config: { privatePackages: { tag: false, version: false } },
      crates: [{ name, publish: false }],
    });
    writeChangeset(workspace.root, { [name]: 'patch' });

    await applyQuietly(workspace);

    expect(versionOf(workspace.root, name)).toBe('0.1.0');
  });

  it('throws when a crate shares an npm package name', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ name }], npmPackage: name });
    writeChangeset(workspace.root, { [name]: 'patch' });

    await expect(applyQuietly(workspace)).rejects.toThrow(/shares its name/v);
  });

  it('refuses a crate inheriting its version from the workspace', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ inheritsVersion: true, name }] });
    writeChangeset(workspace.root, { [name]: 'patch' });

    await expect(applyQuietly(workspace)).rejects.toThrow(/version\.workspace/v);
  });

  it('refuses a crate declaring no version', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ name, omitsVersion: true }] });
    writeChangeset(workspace.root, { [name]: 'patch' });

    await expect(applyQuietly(workspace)).rejects.toThrow(/declares no version, which/v);
  });

  it('releases an npm package beside a crate inheriting its version', async ({ expect }) => {
    const npmPackage = build.packageName();
    const workspace = createCrateWorkspace({
      crates: [{ inheritsVersion: true, name: build.packageName() }],
      npmPackage,
    });
    writeChangeset(workspace.root, { [npmPackage]: 'minor' });

    await applyQuietly(workspace);

    expect(readNpmVersion(workspace.root, npmPackage)).toBe('1.1.0');
  });

  it('releases an npm package beside a requirement changesets cannot express', async ({
    expect,
  }) => {
    const [required, npmPackage] = [build.packageName(), build.packageName()];
    const workspace = createCrateWorkspace({
      crates: [
        { name: required },
        {
          dependencies: [{ name: required, requirement: '>=0.1, <0.3' }],
          name: `${required}-dependent`,
        },
      ],
      npmPackage,
    });
    writeChangeset(workspace.root, { [npmPackage]: 'minor' });

    await applyQuietly(workspace);

    expect(readNpmVersion(workspace.root, npmPackage)).toBe('1.1.0');
  });

  it('refuses a requirement changesets cannot express', async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        { dependencies: [{ name: released, requirement: '>=0.1, <0.3' }], name: dependent },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'patch' });

    await expect(applyQuietly(workspace)).rejects.toThrow(/>=0\.1, <0\.3/v);
  });

  it('updates a requirement declared in a table of its own', async ({ expect }) => {
    const [released, dependent] = [build.packageName(), `${build.packageName()}-dependent`];
    const workspace = createCrateWorkspace({
      crates: [
        { name: released },
        {
          dependencies: [{ name: released, requirement: '0.1.0', shape: 'table' }],
          name: dependent,
        },
      ],
    });
    writeChangeset(workspace.root, { [released]: 'minor' });

    await applyQuietly(workspace);

    expect(dependencyOf(readManifest(workspace.root, dependent), 'dependencies', released))
      .toHaveProperty('version', '0.2.0');
  });
});

describe.concurrent('checkChangesetStatus over a Cargo workspace', () => {
  it('passes when a changeset names a crate', async ({ expect }) => {
    const name = build.packageName();
    const workspace = createCrateWorkspace({ crates: [{ name }] });
    await initRepo(workspace.root);
    const base = await commitAll(workspace.root);
    await updateRef(workspace.root, 'refs/heads/base', base);
    writeChangeset(workspace.root, { [name]: 'patch' });
    await updateRef(workspace.root, 'HEAD', await commitAll(workspace.root, base));
    await readHeadIntoIndex(workspace.root);

    await expect(
      checkChangesetStatus(workspace.root, 'base', captureLogger().logger, workspace.execute),
    ).resolves.toBeUndefined();
  });
});

import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { checkChangesetStatus } from '#src/release/changesets.js';
import { captureLogger, createTempDir } from '#test/helpers.js';
import {
  type CrateWorkspace,
  type CrateWorkspaceOptions,
  crateDir,
  createCrateWorkspace,
  writeChangeset,
} from '#test/release/changeset-crate-fixtures.js';
import {
  commitAll,
  initRepo,
  readHeadIntoIndex,
  updateRef,
} from '#test/release/commands/fixtures.js';

interface ChangedCrate {
  readonly base: string;
  readonly name: string;
  readonly workspace: CrateWorkspace;
}

interface ChangeOptions extends Partial<CrateWorkspaceOptions> {
  /**
   * The crate the file is written in, the workspace's first unless named.
   */
  readonly in?: { readonly name: string; readonly parent?: string };
}

// Crates committed as `base`, then a file in one written, to be committed onto it
const changeCrate = async (file: string, options: ChangeOptions = {}): Promise<ChangedCrate> => {
  const name = build.packageName();
  const { in: target = { name }, ...workspaceOptions } = options;
  const workspace = createCrateWorkspace({ crates: [{ name }], ...workspaceOptions });
  await initRepo(workspace.root);
  const base = await commitAll(workspace.root);
  await updateRef(workspace.root, 'refs/heads/base', base);
  const written = path.join(crateDir(workspace.root, target.name, target.parent), file);
  mkdirSync(path.dirname(written), { recursive: true });
  writeFileSync(written, '// changed\n');

  return { base, name, workspace };
};

const commitHead = async ({ base, workspace }: ChangedCrate): Promise<void> => {
  await updateRef(workspace.root, 'HEAD', await commitAll(workspace.root, base));
  await readHeadIntoIndex(workspace.root);
};

const checkHead = async (changed: ChangedCrate, root = changed.workspace.root): Promise<void> => {
  await commitHead(changed);
  await checkChangesetStatus(root, 'base', captureLogger().logger, changed.workspace.execute);
};

describe.concurrent('checkChangesetStatus over a Cargo workspace', () => {
  it('passes when a changeset covers a changed crate', async ({ expect }) => {
    const changed = await changeCrate('src/lib.rs');
    writeChangeset(changed.workspace.root, { [changed.name]: 'patch' });

    await expect(checkHead(changed)).resolves.toBeUndefined();
  });

  it('throws when a crate changed with no changeset', async ({ expect }) => {
    const changed = await changeCrate('src/lib.rs');

    await expect(checkHead(changed)).rejects.toThrow(/no changesets were found/v);
  });

  it('counts a change in a nested crate against it alone', async ({ expect }) => {
    const [outer, inner] = [build.packageName(), `${build.packageName()}-inner`];
    const changed = await changeCrate('src/lib.rs', {
      config: { privatePackages: { tag: false, version: false } },
      crates: [{ name: outer }, { name: inner, parent: outer, publish: false }],
      in: { name: inner, parent: outer },
    });

    await expect(checkHead(changed)).resolves.toBeUndefined();
  });

  it('counts a crate change from a root spelled through a symlink', async ({ expect }) => {
    const changed = await changeCrate('src/lib.rs');
    const link = path.join(createTempDir(), 'link');
    symlinkSync(changed.workspace.root, link);

    await expect(checkHead(changed, link)).rejects.toThrow(/no changesets were found/v);
  });

  it('passes when only a file the config excludes changed in a crate', async ({ expect }) => {
    const changed = await changeCrate('tests/it.rs', {
      config: { changedFilePatterns: ['**', '!tests/**'] },
    });

    await expect(checkHead(changed)).resolves.toBeUndefined();
  });
});

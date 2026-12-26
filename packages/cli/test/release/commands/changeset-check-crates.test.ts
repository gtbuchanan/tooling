import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { ExecResult } from '#src/core/process.js';
import { type CatalogGateDeps, runChangesetCheck } from '#src/release/commands/changeset.js';
import {
  type CrateDependency,
  type CrateSpec,
  type CrateWorkspace,
  type RootTables,
  createCrateWorkspace,
  rootManifest,
  writeChangeset,
} from '#test/release/changeset-crate-fixtures.js';
import { fail, ok } from '#test/release/commands/fixtures.js';

const forkPoint = 'abc123';

/*
 * git answers as though the base held `baseManifest` as its root
 * `Cargo.toml` and the head's `pnpm-workspace.yaml` unchanged, so only the
 * Cargo side differs; cargo goes to the workspace's own stub.
 */
const depsFor = (workspace: CrateWorkspace, baseManifest: string): CatalogGateDeps => {
  const showGit = (args: readonly string[]): ExecResult => {
    const [subcommand, ...rest] = args.slice(2);
    const last = rest.at(-1) ?? '';
    switch (subcommand) {
      case 'ls-tree': {
        return ok(last);
      }
      case 'merge-base':
      case 'rev-parse': {
        return ok(forkPoint);
      }
      case 'show': {
        const file = last.slice(`${forkPoint}:./`.length);

        return ok(file === 'Cargo.toml'
          ? baseManifest
          : readFileSync(path.join(workspace.root, file), 'utf8'));
      }
      default: {
        return fail('unexpected git call');
      }
    }
  };

  return {
    checkStatus: () => Promise.resolve(),
    execute: (command, args, options) =>
      (command === 'git'
        ? Promise.resolve(showGit(args))
        : workspace.execute(command, args, options)),
  };
};

const external = (name: string, requirement: string, shape?: Partial<CrateDependency>) =>
  ({ isExternal: true, name, requirement, shape: 'inherited', ...shape }) as const;

// A workspace of `crates` whose one inherited entry moved from 1.0.0 to 2.0.0
const rerangedWorkspace = (
  crates: (requirement: string) => readonly CrateSpec[],
): { readonly deps: CatalogGateDeps; readonly workspace: CrateWorkspace } => {
  const workspace = createCrateWorkspace({ crates: crates('2.0.0') });

  return { deps: depsFor(workspace, rootManifest(crates('1.0.0'))), workspace };
};

// A workspace of `crates` whose root tables moved from `base` to `head`
const retabledWorkspace = (
  crates: readonly CrateSpec[],
  base: RootTables,
  head: RootTables,
): { readonly deps: CatalogGateDeps; readonly workspace: CrateWorkspace } => {
  const workspace = createCrateWorkspace({ crates, workspace: head });

  return { deps: depsFor(workspace, rootManifest(crates, base)), workspace };
};

describe.concurrent('runChangesetCheck on a Cargo workspace', () => {
  it('flags a crate inheriting a changed workspace dependency', async ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement =>
      [{ dependencies: [external(dependency, requirement)], name: crate }]);

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toHaveLength(1);
    expect(drift[0]).toContain(crate);
  });

  it('flags a crate inheriting it as a build dependency', async ({ expect }) => {
    const dependency = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement => [{
      dependencies: [external(dependency, requirement, { kind: 'build' })],
      name: build.packageName(),
    }]);

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toHaveLength(1);
  });

  it('flags a crate inheriting it for one target', async ({ expect }) => {
    const dependency = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement => [{
      dependencies: [external(dependency, requirement, { target: 'cfg(unix)' })],
      name: build.packageName(),
    }]);

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toHaveLength(1);
  });

  it('passes a crate inheriting it only as a dev-dependency', async ({ expect }) => {
    const dependency = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement => [{
      dependencies: [external(dependency, requirement, { kind: 'dev' })],
      name: build.packageName(),
    }]);

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toStrictEqual([]);
  });

  it('passes a crate that declares publish = false', async ({ expect }) => {
    const dependency = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement => [{
      dependencies: [external(dependency, requirement)],
      name: build.packageName(),
      publish: false,
    }]);

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toStrictEqual([]);
  });

  it('passes a crate a changeset releases', async ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();
    const { deps, workspace } = rerangedWorkspace(requirement =>
      [{ dependencies: [external(dependency, requirement)], name: crate }]);
    writeChangeset(workspace.root, { [crate]: 'patch' });

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toStrictEqual([]);
  });

  it('passes a crate the changesets config ignores', async ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();
    const crates = (requirement: string): readonly CrateSpec[] =>
      [{ dependencies: [external(dependency, requirement)], name: crate }];
    const workspace = createCrateWorkspace({
      config: { ignore: [crate] },
      crates: crates('2.0.0'),
    });
    const deps = depsFor(workspace, rootManifest(crates('1.0.0')));

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toStrictEqual([]);
  });

  it('flags a crate inheriting a changed package field', async ({ expect }) => {
    const { deps, workspace } = retabledWorkspace(
      [{ inheritedFields: ['rust-version'], name: build.packageName() }],
      { package: { 'rust-version': '1.80' } },
      { package: { 'rust-version': '1.85' } },
    );

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toHaveLength(1);
  });

  it('flags a crate inheriting changed lints', async ({ expect }) => {
    const { deps, workspace } = retabledWorkspace(
      [{ inheritsLints: true, name: build.packageName() }],
      { lints: ['rust.unsafe_code = "warn"'] },
      { lints: ['rust.unsafe_code = "forbid"'] },
    );

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toHaveLength(1);
  });

  /*
   * gtb version can't bump a version the workspace holds, so demanding a
   * changeset for it would ask for a release that then refuses to run.
   */
  it('passes a crate inheriting a changed workspace version', async ({ expect }) => {
    const { deps, workspace } = retabledWorkspace(
      [{ inheritsVersion: true, name: build.packageName() }],
      { package: { version: '0.1.0' } },
      { package: { version: '0.2.0' } },
    );

    const drift = await runChangesetCheck({ cwd: workspace.root }, deps);

    expect(drift).toStrictEqual([]);
  });
});

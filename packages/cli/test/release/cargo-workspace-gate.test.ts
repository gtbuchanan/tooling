import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import {
  type CrateConsumer,
  checkWorkspaceInheritanceGate,
} from '#src/release/cargo-workspace-gate.js';
import type { InheritedEntry } from '#src/release/workspace-crates.js';

const manifestOf = (table: string, entries: readonly string[]): string =>
  ['[workspace]', 'members = ["crates/*"]', '', `[workspace.${table}]`, ...entries, '']
    .join('\n');

const manifestWith = (entries: readonly string[]): string => manifestOf('dependencies', entries);

const dependency = (name: string): InheritedEntry => ({ kind: 'dependency', name });

const publishedCrate = (
  name: string,
  inherited: string | InheritedEntry,
): CrateConsumer => ({
  inherited: [typeof inherited === 'string' ? dependency(inherited) : inherited],
  isPublished: true,
  name,
});

const changesetFor = (name: string): string => `---\n'${name}': patch\n---\n\nBump it\n`;

describe.concurrent(checkWorkspaceInheritanceGate, () => {
  it('reports a published crate inheriting a re-ranged entry', ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [],
      crates: [publishedCrate(crate, dependency)],
      headManifest: manifestWith([`${dependency} = "2.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
    expect(drift[0]).toContain(crate);
    expect(drift[0]).toContain(dependency);
  });

  it('reports an entry whose features changed', ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = { version = "1", features = ["a"] }`]),
      changesetSources: [],
      crates: [publishedCrate(crate, dependency)],
      headManifest: manifestWith([`${dependency} = { version = "1", features = ["b"] }`]),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
  });

  it('reports an entry added since the base', ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([]),
      changesetSources: [],
      crates: [publishedCrate(crate, dependency)],
      headManifest: manifestWith([`${dependency} = "1.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
  });

  it('reads a base that predates the manifest as declaring nothing', ({ expect }) => {
    const dependency = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: '',
      changesetSources: [],
      crates: [publishedCrate(build.packageName(), dependency)],
      headManifest: manifestWith([`${dependency} = "1.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
  });

  it('reports nothing for an entry rewritten in an equivalent form', ({ expect }) => {
    const dependency = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [],
      crates: [publishedCrate(build.packageName(), dependency)],
      headManifest: manifestWith([`${dependency} = { version = "1.0.0" }`]),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });

  it('reports nothing for a crate that inherits a different entry', ({ expect }) => {
    const dependency = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [],
      crates: [publishedCrate(build.packageName(), `${dependency}-other`)],
      headManifest: manifestWith([`${dependency} = "2.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });

  it('reports nothing for an unpublished crate', ({ expect }) => {
    const dependency = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [],
      crates: [{ ...publishedCrate(build.packageName(), dependency), isPublished: false }],
      headManifest: manifestWith([`${dependency} = "2.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });

  it('reports nothing for an ignored crate', ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [],
      crates: [publishedCrate(crate, dependency)],
      headManifest: manifestWith([`${dependency} = "2.0.0"`]),
      ignored: new Set([crate]),
    });

    expect(drift).toStrictEqual([]);
  });

  it('accepts a changeset naming the crate', ({ expect }) => {
    const dependency = build.packageName();
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestWith([`${dependency} = "1.0.0"`]),
      changesetSources: [changesetFor(crate)],
      crates: [publishedCrate(crate, dependency)],
      headManifest: manifestWith([`${dependency} = "2.0.0"`]),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });

  it('reports a crate inheriting a changed package field', ({ expect }) => {
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestOf('package', ['rust-version = "1.80"']),
      changesetSources: [],
      crates: [publishedCrate(crate, { field: 'rust-version', kind: 'package' })],
      headManifest: manifestOf('package', ['rust-version = "1.85"']),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
    expect(drift[0]).toContain('rust-version');
  });

  it('reports nothing for a crate inheriting a different package field', ({ expect }) => {
    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestOf('package', ['rust-version = "1.80"']),
      changesetSources: [],
      crates: [publishedCrate(build.packageName(), { field: 'edition', kind: 'package' })],
      headManifest: manifestOf('package', ['rust-version = "1.85"']),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });

  it('reports a crate inheriting changed lints', ({ expect }) => {
    const crate = build.packageName();

    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestOf('lints', ['rust.unsafe_code = "warn"']),
      changesetSources: [],
      crates: [publishedCrate(crate, { kind: 'lints' })],
      headManifest: manifestOf('lints', ['rust.unsafe_code = "forbid"']),
      ignored: new Set(),
    });

    expect(drift).toHaveLength(1);
    expect(drift[0]).toContain(crate);
  });

  it('reports nothing for lints a crate does not inherit', ({ expect }) => {
    const drift = checkWorkspaceInheritanceGate({
      baseManifest: manifestOf('lints', ['rust.unsafe_code = "warn"']),
      changesetSources: [],
      crates: [publishedCrate(build.packageName(), build.packageName())],
      headManifest: manifestOf('lints', ['rust.unsafe_code = "forbid"']),
      ignored: new Set(),
    });

    expect(drift).toStrictEqual([]);
  });
});

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import type { CliSource, WorkspaceDiscovery } from '#src/core/discovery.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { planCargoWorkspace } from '#src/toolchains/rust/workspace-plan.js';
import { turboDependency } from '#src/toolchains/turbo/capabilities.js';
import { cliOnPath, createTempDir, makeDiscovery, monorepoOf } from '#test/helpers.js';

const gtbBuilt: CliSource = { kind: 'dependency', packageManager: 'pnpm' };

interface RootOptions {
  readonly cli?: CliSource;
  readonly hasLockfile?: boolean;
  readonly hasTurboDependency?: boolean;
  readonly manifest: string;
  /**
   * What the cargo metadata probe collected (defaults to what cargo reports
   * for the manifest: no crates in a virtual workspace, nothing elsewhere).
   */
  readonly metadata?: CargoMetadata;
}

/*
 * A gtb-built monorepo whose root holds `manifest` as its Cargo.toml, and a
 * Cargo.lock unless told otherwise, with the capability discovery would
 * detect from it.
 */
const rootWith = (options: RootOptions): PlanContext => {
  const { cli = gtbBuilt, hasLockfile = true, hasTurboDependency = true, manifest } = options;
  const rootDir = createTempDir();
  writeFileSync(path.join(rootDir, 'Cargo.toml'), manifest);
  if (hasLockfile) {
    writeFileSync(path.join(rootDir, 'Cargo.lock'), 'version = 4\n');
  }
  const isVirtual = !manifest.includes('[package]');
  const metadata = options.metadata ??
    (isVirtual ? { crates: [], kind: 'resolved', targetDirectory: rootDir } : { kind: 'absent' });
  const discovery: WorkspaceDiscovery = {
    ...makeDiscovery(monorepoOf(), {
      capabilities: new Set([
        ...(isVirtual ? [cargoWorkspace] : []),
        ...(hasTurboDependency ? [turboDependency] : []),
      ]),
      cli,
      probes: new Map([[cargoMetadata, metadata]]),
    }),
    rootDir,
  };

  return createPlanContext(discovery);
};

const namedWorkspace = (): string =>
  `[workspace]\nmembers = ["crates/*"]\n\n[workspace.metadata]\nname = "${build.packageName()}"\n`;

const messagesOf = (findings: readonly Finding[]): readonly string[] =>
  findings.map(finding => (finding.kind === 'problem' ? finding.message : finding.path));

describe.concurrent(planCargoWorkspace, () => {
  it('flags a virtual workspace without a Cargo.lock', ({ expect }) => {
    const context = rootWith({ hasLockfile: false, manifest: namedWorkspace() });

    expect(messagesOf(planCargoWorkspace(context)))
      .toStrictEqual([expect.stringContaining('Cargo.lock')]);
  });

  it('flags nothing for a named, locked virtual workspace', ({ expect }) => {
    const context = rootWith({ manifest: namedWorkspace() });

    expect(planCargoWorkspace(context)).toStrictEqual([]);
  });

  // Each crate's lint then falls back to turbo's clippy, which passes what CI rejects
  it('flags a workspace cargo metadata fails on', ({ expect }) => {
    const message = `cargo metadata failed: error: ${build.packageName()}`;
    const context = rootWith({ manifest: namedWorkspace(), metadata: { kind: 'failed', message } });

    expect(messagesOf(planCargoWorkspace(context)))
      .toStrictEqual([expect.stringContaining(message)]);
  });

  // Only a declared target gets a task, so a table gtb can't read would otherwise pack nothing
  it('flags binary archives gtb can\'t follow', ({ expect }) => {
    const message = `${build.packageName()}: binaries declares no targets to archive for`;
    const metadata: CargoMetadata = {
      crates: [{
        archive: { kind: 'invalid', message },
        binaries: ['tool'],
        isCratesIoPublishable: false,
        name: build.packageName(),
        version: '0.1.0',
      }],
      kind: 'resolved',
      targetDirectory: '/fake/target',
    };
    const context = rootWith({ manifest: namedWorkspace(), metadata });

    expect(messagesOf(planCargoWorkspace(context)))
      .toStrictEqual([expect.stringContaining(message)]);
  });

  it('flags a virtual workspace without a metadata name', ({ expect }) => {
    const context = rootWith({ manifest: '[workspace]\nmembers = ["crates/*"]\n' });

    expect(messagesOf(planCargoWorkspace(context)))
      .toStrictEqual([expect.stringContaining('[workspace.metadata]')]);
  });

  it('flags a workspace whose root is also a crate', ({ expect }) => {
    const manifest = `[package]\nname = "${build.packageName()}"\nversion = "0.1.0"\n\n` +
      namedWorkspace();
    const context = rootWith({ manifest });

    expect(messagesOf(planCargoWorkspace(context)))
      .toStrictEqual([expect.stringContaining('virtual workspace')]);
  });

  it('flags nothing for a lone crate at the root', ({ expect }) => {
    const manifest = `[package]\nname = "${build.packageName()}"\nversion = "0.1.0"\n`;

    expect(planCargoWorkspace(rootWith({ manifest }))).toStrictEqual([]);
  });

  // Without turbo, nothing reads the Cargo layout these findings are about
  it('flags nothing in a gtb build that does not depend on turbo', ({ expect }) => {
    const context = rootWith({
      hasLockfile: false,
      hasTurboDependency: false,
      manifest: '[workspace]\nmembers = ["crates/*"]\n',
    });

    expect(planCargoWorkspace(context)).toStrictEqual([]);
  });

  // An hk-only adopter has no generated turbo.json turning turbo's Cargo support on
  it('flags nothing in a repository gtb does not build', ({ expect }) => {
    const context = rootWith({
      cli: cliOnPath,
      manifest: '[workspace]\nmembers = ["crates/*"]\n',
    });

    expect(planCargoWorkspace(context)).toStrictEqual([]);
  });
});

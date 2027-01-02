import { statSync } from 'node:fs';
import path from 'node:path';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { readProbe } from '#src/core/probe.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import {
  hasCargoWorkspaceName,
  isCrateWorkspace,
  readCargoManifest,
} from '#src/toolchains/rust/manifest.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { isTurboBuild } from '#src/toolchains/turbo/capabilities.js';

const problem = (message: string): Finding => ({ kind: 'problem', message });

/*
 * turbo names the workspace's own package from the metadata and refuses
 * to run anything without it, so the flag sync turns on would fail every
 * run, JavaScript tasks included.
 */
const missingName = (rootDir: string): readonly Finding[] =>
  (hasCargoWorkspaceName(readCargoManifest(rootDir))
    ? []
    : [problem(
        `${rootDir}: Cargo.toml needs a [workspace.metadata] name, which turbo names ` +
        'the workspace by — every turbo run fails without one',
      )]);

/*
 * Every Cargo task gtb runs passes --locked, which fails without a lockfile
 * to hold cargo to, and turbo falls back to conservative hashing.
 */
const missingLockfile = (rootDir: string): readonly Finding[] =>
  (statSync(path.join(rootDir, 'Cargo.lock'), { throwIfNoEntry: false })?.isFile() === true
    ? []
    : [problem(
        `${rootDir}: Cargo.lock is missing — run cargo generate-lockfile and commit it, ` +
        'since every Cargo task runs with --locked',
      )]);

/*
 * turbo discovers only a virtual workspace, so gtb turns nothing on for one
 * whose root is also a crate, and no Cargo task runs under any aggregate.
 */
const crateRoot = (rootDir: string): readonly Finding[] =>
  (isCrateWorkspace(readCargoManifest(rootDir))
    ? [problem(
        `${rootDir}: Cargo.toml declares a [package] beside its [workspace] — turbo runs ` +
        'Cargo tasks only for a virtual workspace, so move the root crate into a member',
      )]
    : []);

/*
 * Without the crates, sync leaves each crate's lint on turbo's clippy,
 * which passes test code and warnings that the workspace's lint rejects.
 */
const metadataFailure = (rootDir: string, metadata: CargoMetadata): readonly Finding[] =>
  (metadata.kind === 'failed'
    ? [problem(
        `${rootDir}: ${metadata.message} — gtb lists the crates from it, so each ` +
        'crate\'s lint keeps turbo\'s clippy until it succeeds',
      )]
    : []);

/*
 * A crate's archives get a task only for a target gtb read from its table,
 * so a table it can't follow would otherwise archive nothing and fail no
 * task.
 */
const invalidArchives = (rootDir: string, metadata: CargoMetadata): readonly Finding[] =>
  (metadata.kind === 'resolved'
    ? metadata.crates
        .map(({ archive }) => archive)
        .filter(archive => archive.kind === 'invalid')
        .map(({ message }) => problem(`${rootDir}: ${message}, so no task archives its binaries`))
    : []);

/*
 * The checks of a virtual workspace, the one shape turbo discovers.
 */
const virtualWorkspace = ({ root, rootDir }: WorkspaceDiscovery): readonly Finding[] => [
  ...missingName(rootDir),
  ...missingLockfile(rootDir),
  ...metadataFailure(rootDir, readProbe(root.probes, cargoMetadata)),
  ...invalidArchives(rootDir, readProbe(root.probes, cargoMetadata)),
];

/**
 * Flags a root Cargo workspace turbo can't run, where gtb builds the
 * workspace with turbo. Each fix is an edit only the author can make, so each is a
 * problem rather than a write.
 */
export const planCargoWorkspace = ({ discovery }: PlanContext): readonly Finding[] => {
  if (!isTurboBuild(discovery)) {
    return [];
  }

  return discovery.root.capabilities.has(cargoWorkspace)
    ? virtualWorkspace(discovery)
    : crateRoot(discovery.rootDir);
};

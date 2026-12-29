import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { createTempDir, makeDiscovery, makePackage } from '#test/helpers.js';

/**
 * cargo metadata for a workspace without a member crate.
 */
export const noCrates: CargoMetadata = {
  crates: [],
  kind: 'resolved',
  targetDirectory: '/fake/target',
};

/**
 * A root Cargo workspace whose manifest ends with `rest`, for which cargo
 * reported `metadata`.
 */
export const cargoWorkspaceWith = (
  rest: string,
  metadata: CargoMetadata = noCrates,
): WorkspaceDiscovery => {
  const rootDir = createTempDir();
  writeFileSync(path.join(rootDir, 'Cargo.toml'), `[workspace]\nmembers = ["crates/*"]\n${rest}`);

  return {
    ...makeDiscovery([makePackage()], {
      capabilities: new Set([cargoWorkspace]),
      probes: new Map([[cargoMetadata, metadata]]),
    }),
    rootDir,
  };
};

/**
 * A root Cargo workspace whose manifest names it `name`, for which cargo
 * reported `metadata`.
 */
export const namedWorkspace = (
  name: string,
  metadata: CargoMetadata = noCrates,
): WorkspaceDiscovery =>
  cargoWorkspaceWith(`\n[workspace.metadata]\nname = "${name}"\n`, metadata);

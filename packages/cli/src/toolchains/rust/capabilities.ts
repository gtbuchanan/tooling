import * as v from 'valibot';
import type { Capability, CapabilitySource } from '#src/core/capability.js';
import { UnknownRecord } from '#src/core/schemas.js';
import { cargoManifestFile, readCargoManifest } from '#src/toolchains/rust/manifest.js';

const VirtualWorkspaceSchema = v.looseObject({
  package: v.optional(v.never()),
  workspace: UnknownRecord,
});

const isVirtualWorkspace = ({ dir, files }: CapabilitySource): boolean =>
  files.includes(cargoManifestFile) && v.is(VirtualWorkspaceSchema, readCargoManifest(dir));

/**
 * Holds a `Cargo.toml` declaring a virtual workspace: a `[workspace]` with no
 * `[package]` of its own, the shape turbo discovers crates from.
 */
export const cargoWorkspace: Capability = {
  detect: isVirtualWorkspace,
  name: 'cargoWorkspace',
};

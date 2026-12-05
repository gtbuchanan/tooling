import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'smol-toml';
import * as v from 'valibot';
import type { Capability, CapabilitySource } from '#src/core/capability.js';
import { UnknownRecord } from '#src/core/schemas.js';

const cargoManifest = 'Cargo.toml';

const VirtualWorkspaceSchema = v.looseObject({
  package: v.optional(v.never()),
  workspace: UnknownRecord,
});

// A manifest that isn't TOML declares nothing, the way cargo refuses it
const isVirtualWorkspace = ({ dir, files }: CapabilitySource): boolean => {
  if (!files.includes(cargoManifest)) {
    return false;
  }
  try {
    const manifest = parse(readFileSync(path.join(dir, cargoManifest), 'utf8'));
    return v.is(VirtualWorkspaceSchema, manifest);
  } catch {
    return false;
  }
};

/**
 * Holds a `Cargo.toml` declaring a virtual workspace: a `[workspace]` with no
 * `[package]` of its own, the shape turbo discovers crates from.
 */
export const cargoWorkspace: Capability = {
  detect: isVirtualWorkspace,
  name: 'cargoWorkspace',
};

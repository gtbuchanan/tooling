import type { Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';

/**
 * The Rust toolchain: what discovery detects for it, and the turbo settings
 * that let turbo discover and cache a Cargo workspace's crates.
 *
 * turbo reads the workspace from the repository root alone, so a package
 * holding one asks for nothing. It leaves every Cargo task uncached wherever
 * Cargo config exists outside the repository, which it cannot hash, so the
 * aggregates Cargo runs under opt back in: that config is trusted not to
 * change results. Library `build` stays uncached, since turbo has no outputs
 * to restore for one.
 */
export const rustToolchain: Toolchain = {
  detects: Object.values(capabilities),
  registrations: [],
  turbo: ({ root }) => (root.capabilities.has(capabilities.cargoWorkspace)
    ? { cached: ['check', 'lint'], futureFlags: ['experimentalCargoWorkspaces'] }
    : {}),
};

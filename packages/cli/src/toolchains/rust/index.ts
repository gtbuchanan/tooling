import { Aggregate } from '#src/tasks/aggregates.js';
import type { Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';

/**
 * The Rust toolchain: what discovery detects for it, and the turbo settings
 * that let turbo discover and cache a Cargo workspace's crates.
 *
 * turbo reads the workspace from the repository root alone, so a package
 * holding one asks for nothing. turbo backs `lint` and `check` with clippy
 * and `cargo check` in each crate, so both are declared even where no
 * JavaScript leaf feeds them, which keeps clippy under `check` and CI.
 * turbo leaves every Cargo task uncached wherever Cargo config exists
 * outside the repository, which it cannot hash, so declaring them also opts
 * them back in: that config is trusted not to change results. `build` stays
 * out, since turbo has no outputs to restore for a library crate.
 */
export const rustToolchain: Toolchain = {
  detects: Object.values(capabilities),
  registrations: [],
  turbo: ({ root }) => (root.capabilities.has(capabilities.cargoWorkspace)
    ? {
        futureFlags: ['experimentalCargoWorkspaces'],
        runsUnder: [Aggregate.check, Aggregate.lint],
      }
    : {}),
};

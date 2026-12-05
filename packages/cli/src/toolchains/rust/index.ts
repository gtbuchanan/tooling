import { Aggregate } from '#src/tasks/aggregates.js';
import type { Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';
import { planTestScripts } from '#src/toolchains/rust/plan.js';
import { planCargoWorkspace } from '#src/toolchains/rust/workspace-plan.js';

/**
 * The Rust toolchain: what discovery detects for it, and the turbo settings
 * that let turbo discover, check and test a Cargo workspace's crates.
 *
 * turbo reads the workspace from the repository root alone, so a package
 * holding one asks for nothing. turbo backs `lint` and `check` with clippy
 * and `cargo check` in each crate, so both are declared even where no
 * JavaScript leaf feeds them, which keeps clippy under `check` and CI.
 * turbo also backs `test` with `cargo test`, which `check` runs: turbo's own
 * mapping hashes the toolchain and Cargo's environment, which a task with a
 * command of gtb's would not, and narrows to a crate under `--filter`.
 * turbo leaves every Cargo task uncached wherever Cargo config exists
 * outside the repository, which it cannot hash, so declaring them also opts
 * them back in: that config is trusted not to change results. `build` stays
 * out, since turbo has no outputs to restore for a library crate.
 */
export const rustToolchain: Toolchain = {
  detects: Object.values(capabilities),
  plan: context => [...planCargoWorkspace(context), ...planTestScripts(context)],
  registrations: [],
  turbo: ({ root }) => (root.capabilities.has(capabilities.cargoWorkspace)
    ? {
        futureFlags: ['experimentalCargoWorkspaces'],
        runsUnder: [Aggregate.check, Aggregate.lint],
        tasks: [{ aggregate: Aggregate.check, name: 'test' }],
      }
    : {}),
};

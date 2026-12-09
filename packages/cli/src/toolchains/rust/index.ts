import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { readProbe } from '#src/core/probe.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import type { CommandOverride, Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';
import { cargoWorkspaceName, readCargoManifest } from '#src/toolchains/rust/manifest.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { planTestScripts } from '#src/toolchains/rust/plan.js';
import { releaseBuildOverrides } from '#src/toolchains/rust/release-build.js';
import { planCargoWorkspace } from '#src/toolchains/rust/workspace-plan.js';

// clippy's arguments after the package selection, shared by the workspace and each crate
const clippyFlags = ['--locked', '--all-targets', '--', '-D', 'warnings'];

// The names of the crates cargo reported, or none where it failed, which gtb verify reports
const crateNamesOf = (metadata: CargoMetadata): readonly string[] =>
  (metadata.kind === 'resolved' ? metadata.crates.map(({ name }) => name) : []);

/*
 * turbo's clippy covers libraries and binaries alone and exits 0 on a
 * warning, so test code went unlinted and nothing clippy found failed CI.
 * Overriding the workspace package's own `lint` keeps turbo's Cargo hashing
 * and covers the unfiltered run CI makes. Each crate's `lint` takes the same
 * flags, so a run filtered to one crate rejects what CI rejects. Without
 * the metadata name turbo runs nothing, so there is nothing to override.
 */
const lintOverrides = ({ rootDir, root }: WorkspaceDiscovery): readonly CommandOverride[] => {
  const name = cargoWorkspaceName(readCargoManifest(rootDir));

  return name === undefined
    ? []
    : [
        {
          command: ['cargo', 'clippy', '--workspace', ...clippyFlags],
          package: name,
          task: 'lint',
        },
        ...crateNamesOf(readProbe(root.probes, cargoMetadata)).map((crate): CommandOverride => ({
          command: ['cargo', 'clippy', `--package=${crate}`, ...clippyFlags],
          package: crate,
          task: 'lint',
        })),
      ];
};

/**
 * The Rust toolchain: what discovery detects for it, and the turbo settings
 * that let turbo discover, check, lint and test a Cargo workspace's crates.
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
  probes: [cargoMetadata],
  registrations: [],
  turbo: discovery => (discovery.root.capabilities.has(capabilities.cargoWorkspace)
    ? {
        futureFlags: ['experimentalCargoWorkspaces'],
        overrides: [...lintOverrides(discovery), ...releaseBuildOverrides(discovery)],
        runsUnder: [Aggregate.check, Aggregate.lint],
        tasks: [{ aggregate: Aggregate.check, name: 'test' }],
      }
    : {}),
};

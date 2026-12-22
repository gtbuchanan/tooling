import path from 'node:path';
import type { CliSource, WorkspaceDiscovery } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import { readProbe } from '#src/core/probe.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import { taskCommandName } from '#src/tasks/leaf.js';
import type { TaskOverride, Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';
import {
  cargoCoverageReport,
  testCargo,
  testCargoName,
} from '#src/toolchains/rust/commands/test-cargo.js';
import { cargoWorkspaceName, readCargoManifest } from '#src/toolchains/rust/manifest.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import { planTestScripts } from '#src/toolchains/rust/plan.js';
import { releaseBuildOverrides } from '#src/toolchains/rust/release-build.js';
import { planCargoWorkspace } from '#src/toolchains/rust/workspace-plan.js';

/*
 * The task turbo runs `cargo test` for, which the workspace's `check` waits
 * on and gtb's coverage command replaces.
 */
const cargoTest = 'test';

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
 *
 * The workspace package sits at the root, where the JavaScript tasks `lint`
 * and `check` depend on have no command but hash every file in the
 * repository, so an edit anywhere reran the workspace's clippy. Its own
 * edges keep only the Cargo tasks.
 */
const lintOverrides = (name: string, metadata: CargoMetadata): readonly TaskOverride[] => [
  {
    command: ['cargo', 'clippy', '--workspace', ...clippyFlags],
    dependsOn: [],
    package: name,
    task: Aggregate.lint,
  },
  { dependsOn: [Aggregate.lint, cargoTest], package: name, task: Aggregate.check },
  ...crateNamesOf(metadata).map((crate): TaskOverride => ({
    command: ['cargo', 'clippy', `--package=${crate}`, ...clippyFlags],
    package: crate,
    task: Aggregate.lint,
  })),
];

/*
 * The workspace's tests run through gtb, which writes lcov coverage where
 * the platform allows it, so the report is declared for the Codecov upload
 * and cached as an output, which a cache hit restores for that upload. The
 * built-in `test` name keeps turbo hashing the toolchain and Cargo's
 * environment, which a task named by gtb would lose.
 */
const testOverride = (name: string, cli: CliSource): TaskOverride => ({
  command: [...gtbCommand(cli), taskCommandName, testCargoName],
  outputs: [`${path.posix.dirname(cargoCoverageReport.path)}/**`],
  package: name,
  reports: [cargoCoverageReport],
  task: cargoTest,
});

/*
 * Without the metadata name turbo runs nothing, so there is nothing to
 * override.
 */
const workspaceOverrides = (
  { cli, root, rootDir }: WorkspaceDiscovery,
): readonly TaskOverride[] => {
  const name = cargoWorkspaceName(readCargoManifest(rootDir));

  return name === undefined
    ? []
    : [...lintOverrides(name, readProbe(root.probes, cargoMetadata)), testOverride(name, cli)];
};

/**
 * The Rust toolchain: what discovery detects for it, and the turbo settings
 * that let turbo discover, check, lint and test a Cargo workspace's crates.
 *
 * turbo reads the workspace from the repository root alone, so a package
 * holding one asks for nothing. turbo backs `lint` and `check` with clippy
 * and `cargo check` in each crate, so both are declared even where no
 * JavaScript leaf feeds them, which keeps clippy under `check` and CI.
 * turbo also backs `test` with `cargo test`, which `check` runs, and which
 * `coverage:merge` replays from cache to restore its lcov: turbo's own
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
  registrations: [{ command: testCargo, name: testCargoName }],
  turbo: discovery => (discovery.root.capabilities.has(capabilities.cargoWorkspace)
    ? {
        futureFlags: ['experimentalCargoWorkspaces'],
        overrides: [...workspaceOverrides(discovery), ...releaseBuildOverrides(discovery)],
        runsUnder: [Aggregate.check, Aggregate.lint],
        tasks: [{ aggregates: [Aggregate.check, Aggregate.coverageMerge], name: cargoTest }],
      }
    : {}),
};

import path from 'node:path';
import type { CliSource, WorkspaceDiscovery } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import { readProbe } from '#src/core/probe.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import { taskCommandName } from '#src/tasks/leaf.js';
import type { TaskOverride, Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/rust/capabilities.js';
import {
  binariesPackDestination,
  packBinaries,
  packBinariesName,
} from '#src/toolchains/rust/commands/pack-binaries.js';
import {
  cargoPackDestination,
  packCargo,
  packCargoName,
} from '#src/toolchains/rust/commands/pack-cargo.js';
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
 * turbo maps no Cargo command to `pack:cargo`, so it hashes none of the
 * environment that changes what cargo builds, which the task names itself.
 * Paths that differ between machines, as `CARGO_HOME`, stay out, since
 * they'd only split the cache between CI and CD. The toolchain's version is
 * hashed through the files that pin it, since the workspace package hashes
 * every file in the repository.
 */
const packEnv = [
  'CARGO_BUILD_*',
  'CARGO_ENCODED_RUSTFLAGS',
  'CARGO_PROFILE_*',
  'CARGO_TARGET_*',
  'RUSTC',
  'RUSTC_WRAPPER',
  'RUSTDOCFLAGS',
  'RUSTFLAGS',
  'RUSTUP_TOOLCHAIN',
];

/*
 * turbo's strict environment mode keeps the homes that CI moves from a task
 * whose command is gtb's, so the leaf's cargo read the crates from
 * ~/.cargo. The other path made cargo rebuild every dependency in place,
 * and a `cargo test` running in parallel had released the build lock, so
 * its doctests then failed to load them. Passed through rather than hashed,
 * for the reason `packEnv` leaves them out.
 */
const packPassThroughEnv = ['CARGO_HOME', 'RUSTUP_HOME'];

/*
 * gtb's leaf builds each crate's `.crate` archive and verifies it by
 * building the archive as crates.io would serve it, so a file the archive
 * leaves out fails CI rather than the publish, and copies the archives to
 * the output turbo caches. Its own edges keep it from waiting on the
 * JavaScript tasks, as the workspace's lint does. With no crate to pack, or
 * none known because cargo metadata failed, which gtb verify reports, the
 * task runs nothing.
 */
const packOverrides = (
  name: string,
  metadata: CargoMetadata,
  cli: CliSource,
): readonly TaskOverride[] => {
  const hasPublishable = metadata.kind === 'resolved' &&
    metadata.crates.some(({ isCratesIoPublishable }) => isCratesIoPublishable);

  return hasPublishable
    ? [{
        command: [...gtbCommand(cli), taskCommandName, packCargoName],
        dependsOn: [],
        env: packEnv,
        outputs: [`${cargoPackDestination}/**`],
        package: name,
        passThroughEnv: packPassThroughEnv,
        task: packCargoName,
      }]
    : [];
};

/*
 * gtb's leaf builds the crates that ship binary archives for release and
 * archives their binaries for the host target, hashing and passing through
 * what `pack:cargo` does for the same reasons. A crate whose table gtb
 * can't follow keeps the task, so it fails with why rather than shipping
 * nothing.
 */
const binariesOverrides = (
  name: string,
  metadata: CargoMetadata,
  cli: CliSource,
): readonly TaskOverride[] => {
  const hasArchives = metadata.kind === 'resolved' &&
    metadata.crates.some(({ archive }) => archive.kind !== 'none');

  return hasArchives
    ? [{
        command: [...gtbCommand(cli), taskCommandName, packBinariesName],
        dependsOn: [],
        env: packEnv,
        outputs: [`${binariesPackDestination}/**`],
        package: name,
        passThroughEnv: packPassThroughEnv,
        task: packBinariesName,
      }]
    : [];
};

/*
 * Without the metadata name turbo runs nothing, so there is nothing to
 * override.
 */
const workspaceOverrides = (
  { cli, root, rootDir }: WorkspaceDiscovery,
): readonly TaskOverride[] => {
  const name = cargoWorkspaceName(readCargoManifest(rootDir));
  const metadata = readProbe(root.probes, cargoMetadata);

  return name === undefined
    ? []
    : [
        ...lintOverrides(name, metadata),
        ...packOverrides(name, metadata, cli),
        ...binariesOverrides(name, metadata, cli),
        testOverride(name, cli),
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
 * turbo also backs `test` with `cargo test`, which `check` runs, and which
 * `coverage:merge` replays from cache to restore its lcov: turbo's own
 * mapping hashes the toolchain and Cargo's environment, which a task with a
 * command of gtb's would not, and narrows to a crate under `--filter`.
 * turbo leaves every Cargo task uncached wherever Cargo config exists
 * outside the repository, which it cannot hash, so declaring them also opts
 * them back in: that config is trusted not to change results. `build` stays
 * out, since turbo has no outputs to restore for a library crate.
 * `pack:cargo` packages and verifies the workspace's crates under `pack`,
 * and `pack:binaries` archives the binaries of the crates that ship them.
 */
export const rustToolchain: Toolchain = {
  detects: Object.values(capabilities),
  plan: context => [...planCargoWorkspace(context), ...planTestScripts(context)],
  probes: [cargoMetadata],
  registrations: [
    { command: packBinaries, name: packBinariesName },
    { command: packCargo, name: packCargoName },
    { command: testCargo, name: testCargoName },
  ],
  turbo: discovery => (discovery.root.capabilities.has(capabilities.cargoWorkspace)
    ? {
        futureFlags: ['experimentalCargoWorkspaces'],
        overrides: [...workspaceOverrides(discovery), ...releaseBuildOverrides(discovery)],
        runsUnder: [Aggregate.check, Aggregate.lint],
        tasks: [
          { aggregates: [Aggregate.pack], name: packBinariesName },
          { aggregates: [Aggregate.pack], name: packCargoName },
          { aggregates: [Aggregate.check, Aggregate.coverageMerge], name: cargoTest },
        ],
      }
    : {}),
};

import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { run } from '#src/core/process.js';
import { type CargoMetadata, readCargoMetadata } from '#src/toolchains/rust/metadata.js';

/**
 * The `gtb task` subcommand a Cargo workspace's own `pack:cargo` runs.
 */
export const packCargoName = 'pack:cargo';

/**
 * Where `pack:cargo` puts each crate's archive, relative to the workspace
 * root.
 */
export const cargoPackDestination = 'dist/packages/cargo';

/**
 * One archive `pack:cargo` copies out of cargo's target directory.
 */
export interface CargoArchive {
  readonly destination: string;
  readonly source: string;
}

/**
 * What `pack:cargo` runs: cargo with these arguments, then copies the
 * archives; nothing, where no crate is bound for crates.io; or nothing, with
 * why, where cargo metadata failed.
 */
export type CargoPackPlan =
  | {
    readonly archives: readonly CargoArchive[];
    readonly args: readonly string[];
    readonly kind: 'run';
  }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'none' };

/**
 * How `pack:cargo` packages the workspace cargo reported in `metadata`.
 * @remarks
 * One cargo run over every crate bound for crates.io, since only that
 * verifies a crate depending on a sibling crates.io doesn't hold yet: cargo
 * serves the sibling from the archive it just built. A crate declaring
 * `publish = false` stays out, since cargo refuses to package a path
 * dependency without a version, as an internal crate's may be, and so does
 * one restricted to other registries, which gtb doesn't publish to. cargo
 * needs `--registry` wherever the crates' `publish` lists differ.
 * `--allow-dirty` packages the working tree, which is what turbo hashes,
 * where cargo would otherwise refuse uncommitted changes and fail a local
 * build. cargo writes the archives into its target directory, which config
 * can move anywhere, so they're copied to a path of gtb's own.
 */
export const planCargoPack = (metadata: CargoMetadata): CargoPackPlan => {
  if (metadata.kind === 'absent') {
    return { kind: 'failed', message: 'the root holds no Cargo workspace' };
  }
  if (metadata.kind === 'failed') {
    return metadata;
  }

  const crates = metadata.crates.filter(({ isCratesIoPublishable }) => isCratesIoPublishable);
  if (crates.length === 0) {
    return { kind: 'none' };
  }

  return {
    archives: crates.map(({ name, version }) => {
      const archive = `${name}-${version}.crate`;

      return {
        destination: path.join(cargoPackDestination, archive),
        source: path.join(metadata.targetDirectory, 'package', archive),
      };
    }),
    args: [
      'package',
      '--locked',
      '--allow-dirty',
      '--registry',
      'crates-io',
      ...crates.map(({ name }) => `--package=${name}`),
    ],
    kind: 'run',
  };
};

/**
 * What `runCargoPack` reads the workspace from and runs cargo with.
 */
export interface CargoPackDeps {
  readonly dir: string;
  readonly extra: readonly string[];
  readonly metadata: CargoMetadata;
  readonly runCargo: (args: readonly string[]) => Promise<void>;
}

/**
 * Packages and verifies the workspace's crates bound for crates.io, leaving
 * each one's archive in `dist/packages/cargo/`.
 * @remarks
 * The destination is emptied first, since cargo's target directory keeps
 * every version it ever packaged and only the current ones are released.
 */
export const runCargoPack = async (
  { dir, extra, metadata, runCargo }: CargoPackDeps,
): Promise<void> => {
  const plan = planCargoPack(metadata);
  if (plan.kind === 'failed') {
    throw new Error(plan.message);
  }
  if (plan.kind === 'none') {
    return;
  }

  await runCargo([...plan.args, ...extra]);
  const destination = path.join(dir, cargoPackDestination);
  rmSync(destination, { force: true, recursive: true });
  mkdirSync(destination, { recursive: true });
  for (const archive of plan.archives) {
    copyFileSync(archive.source, path.join(dir, archive.destination));
  }
};

/**
 * Packages and verifies the workspace's crates bound for crates.io into
 * `dist/packages/cargo/`.
 */
export const packCargo = defineCommand({
  meta: {
    description: 'Package and verify the crates bound for crates.io to dist/packages/cargo',
    name: packCargoName,
  },
  run: async ({ rawArgs }) => {
    const dir = process.cwd();
    await runCargoPack({
      dir,
      extra: rawArgs,
      metadata: readCargoMetadata(dir),
      runCargo: async args => run('cargo', { args }),
    });
  },
});

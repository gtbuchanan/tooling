import type { CargoRun } from '#src/toolchains/rust/metadata.js';

/**
 * A target `cargo metadata` lists for a package.
 */
export interface Target {
  readonly kind: readonly string[];
  readonly name: string;
}

/**
 * A fake crate, as `cargo metadata` lists it.
 */
export interface Package {
  /**
   * The crate's `[package.metadata]` table, as cargo reports it.
   */
  readonly metadata?: unknown;
  readonly name: string;
  /**
   * The crate's registries: absent for unrestricted, `[]` for
   * `publish = false`.
   */
  readonly publish?: readonly string[];
  readonly targets?: readonly Target[];
  readonly version?: string;
}

/**
 * The crates a fake `cargo metadata` run reports.
 */
export interface OutputOptions {
  readonly members: readonly Package[];
  readonly others?: readonly Package[];
  readonly targetDirectory?: string;
}

/**
 * The target directory a fake run reports unless told otherwise.
 */
export const defaultTargetDirectory = '/fake/root/target';

// The package id cargo gives a crate, as `workspace_members` lists it
const packageId = (name: string, version = '0.1.0'): string =>
  `path+file:///fake/root/crates/${name}#${name}@${version}`;

/* eslint-disable-next-line unicorn/no-null --
   cargo metadata reports an unrestricted publish and absent metadata as null */
const unrestricted = null;

/**
 * The directory a fake crate's manifest sits in.
 */
export const crateDir = (name: string): string => `/fake/root/crates/${name}`;

const packageOf = (pkg: Package) => ({
  id: packageId(pkg.name, pkg.version),
  manifest_path: `${crateDir(pkg.name)}/Cargo.toml`,
  metadata: pkg.metadata ?? unrestricted,
  name: pkg.name,
  publish: pkg.publish ?? unrestricted,
  targets: pkg.targets ?? [],
  version: pkg.version ?? '0.1.0',
});

/**
 * `cargo metadata` output for a workspace of `members`, listing `others` beside them.
 */
export const metadataOutput = (options: OutputOptions): string => {
  const { members, others = [], targetDirectory = defaultTargetDirectory } = options;

  return JSON.stringify({
    packages: [...members, ...others].map(packageOf),
    target_directory: targetDirectory,
    workspace_members: members.map(({ name, version }) => packageId(name, version)),
  });
};

/**
 * A `cargo metadata` run that exited with `code`.
 */
export const exited = (stdout: string, code = 0, stderr = ''): CargoRun =>
  ({ code, kind: 'exited', stderr, stdout });

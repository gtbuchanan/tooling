import type { Agent } from 'package-manager-detector';
import { localeComparer } from '#src/core/sort.js';
import { containerScript, containerWorkDir } from '#src/toolchains/termux/container-script.js';

/**
 * The Termux userland image. Its tags name the architecture it runs on.
 */
export const image = 'termux/termux-docker';

/*
 * Each image tag, keyed by every name a Docker daemon reports for that
 * architecture: a Linux daemon reports the kernel's, Docker Desktop on macOS
 * Go's.
 */
const tags: Readonly<Record<string, string>> = {
  aarch64: 'aarch64',
  amd64: 'x86_64',
  arm64: 'aarch64',
  x86_64: 'x86_64',
};

/**
 * The termux-docker tag that runs natively on a daemon reporting
 * `architecture` (`docker info --format '{{.Architecture}}'`). The daemon's
 * architecture decides rather than the host's, because the daemon may be
 * remote: the VM a Termux device reaches over ssh, or any `DOCKER_HOST`.
 */
export const imageTag = (architecture: string): string => {
  const tag = tags[architecture];
  if (tag === undefined) {
    throw new Error(`termux-docker has no image for a ${architecture} Docker daemon`);
  }

  return tag;
};

/**
 * The files to stream into the container, from `git ls-files -z` output.
 * `git ls-files -c` still lists a tracked file deleted from the working tree,
 * which tar would fail to open, so `isPresent` filters those out.
 */
export const treeFiles = (
  lsFiles: string,
  isPresent: (file: string) => boolean,
): readonly string[] =>
  lsFiles.split('\0').filter(file => file !== '' && isPresent(file));

/*
 * Libraries every process in the container loads first, both shipped in the
 * bare image so they're there before anything installs:
 *
 * - libc++_shared, for unrs-resolver 1.13's android-arm64 binding, which
 *   eslint-plugin-import-x loads. It needs __emutls_get_address, which
 *   bionic's libc doesn't export; without it the binding fails to load and
 *   reports itself missing. A Termux device carries the same preload in its
 *   shell profile. https://github.com/unrs/unrs-resolver/issues/236
 * - termux-exec, whose postinst can't arm it in a container: it reads an
 *   Android build property getprop doesn't answer there.
 */
const termuxExec = 'LD_PRELOAD=/data/data/com.termux/files/usr/lib/libc++_shared.so' +
  ':/data/data/com.termux/files/usr/lib/libtermux-exec.so';

/*
 * mise settings for the container alone, which a device's own mise config
 * would otherwise make. mise's node finds no Android build, so its npm backend
 * takes Termux's from pkg; on a device, setting the list would replace the
 * user's. The copied tree sits outside every path mise trusts, and the install
 * of a mise-pinned gtb reads its config before the task runs. Checked in
 * termux-docker, where mise's npm backend installs and runs gtb.
 */
const miseSettings = [
  'MISE_DISABLE_TOOLS=node',
  `MISE_TRUSTED_CONFIG_PATHS=${containerWorkDir}`,
] as const;

/**
 * The packages every container gets: node and npm for the workspace, git for
 * the snapshot repository turbo hashes through, jq for scripts, and mise for
 * repositories whose tasks run through it.
 */
export const basePackages: readonly string[] = ['git', 'jq', 'mise', 'nodejs', 'npm'];

/**
 * Inputs to {@link planPackages}.
 */
export interface PackagesOptions {
  /**
   * Whether the repository is a Cargo workspace.
   */
  readonly cargo: boolean;
  /**
   * Packages the caller asked for beyond the ones gtb decides on.
   */
  readonly extra: readonly string[];
  readonly tag: string;
}

/*
 * Termux's package of the Rust standard library for each image tag. rust
 * depends on it at any version, so a stale one survives the install unless
 * it is named.
 */
const rustStd: Readonly<Record<string, string>> = {
  aarch64: 'rust-std-aarch64-linux-android',
  x86_64: 'rust-std-x86-64-linux-android',
};

const rustPackages = (tag: string): readonly string[] => {
  const std = rustStd[tag];
  if (std === undefined) {
    throw new Error(`gtb termux exec knows no Rust standard library package for ${tag}`);
  }

  return ['rust', std];
};

/**
 * The packages to install in a container for the image `tag`: the base set,
 * Rust's toolchain for a Cargo workspace, and the extras asked for.
 */
export const planPackages = (options: PackagesOptions): readonly string[] => [
  ...new Set([
    ...basePackages,
    ...(options.cargo ? rustPackages(options.tag) : []),
    ...options.extra,
  ]),
];

/**
 * Whether the container installs pnpm, and which.
 */
export type PackageManagerSetup =
  | { readonly kind: 'bundled' }
  | { readonly kind: 'global'; readonly spec: string }
  | { readonly kind: 'termux'; readonly package: string };

/**
 * The package manager a repository declares, as package-manager-detector
 * reports it.
 */
export interface DeclaredPackageManager {
  /**
   * The name and, where it matters, the major line (`yarn@berry`), which
   * package-manager-detector resolves commands by.
   */
  readonly agent: Agent;
  readonly name: string;
  readonly version?: string | undefined;
}

/*
 * The version a package manager installed from npm is pinned to. It fails
 * rather than taking whatever npm calls latest.
 */
const pinnedVersion = ({ name, version }: DeclaredPackageManager): string => {
  if (version === undefined) {
    throw new Error(
      `gtb termux exec needs a ${name} version: ` +
      'pin one in package.json `packageManager` or `devEngines`',
    );
  }

  return version;
};

/*
 * The npm package each line of yarn publishes as: `yarn` stops at 1.x, and
 * later majors publish their bundled CLI on their own.
 */
const yarnPackage = (version: string): string =>
  (version.startsWith('1.') ? 'yarn' : '@yarnpkg/cli-dist');

/*
 * How each package manager other than npm reaches the container.
 */
const packageManagerSetups: Readonly<Record<
  string,
  (declared: DeclaredPackageManager) => PackageManagerSetup
>> = {
  bun: () => ({ kind: 'termux', package: 'bun' }),
  pnpm: declared => ({ kind: 'global', spec: `pnpm@${pinnedVersion(declared)}` }),
  yarn: (declared) => {
    const version = pinnedVersion(declared);

    return { kind: 'global', spec: `${yarnPackage(version)}@${version}` };
  },
};

/**
 * How the container gets the package manager the repository declares in a
 * lockfile, `packageManager` or `devEngines`:
 *
 * - npm comes with Node.js, as it does for a repository that declares none.
 * - pnpm and yarn come from npm at the version the repository pins, and fail
 *   without one. pnpm comes from npm rather than Termux's package because
 *   `@gtbuchanan/pnpm-termux-shim` runs the copy under
 *   `$PREFIX/lib/node_modules`.
 * - bun comes from Termux, since it publishes no build that runs on bionic.
 *   Termux packages one version at a time, so a pinned version isn't kept.
 * - Any other fails, naming it.
 */
export const planPackageManager = (
  declared: DeclaredPackageManager | undefined,
): PackageManagerSetup => {
  if (declared === undefined || declared.name === 'npm') {
    return { kind: 'bundled' };
  }
  const setup = packageManagerSetups[declared.name];
  if (setup === undefined) {
    throw new Error(`gtb termux exec can't provision ${declared.name} in a container`);
  }

  return setup(declared);
};

/*
 * The container script's configuration, as `-e` arguments. A package manager
 * Termux packages installs with the other packages.
 */
const scriptVariables = (options: ContainerRunOptions): readonly string[] => [
  '-e',
  `GTB_TERMUX_PACKAGES=${[
    ...options.packages,
    ...(options.packageManager.kind === 'termux' ? [options.packageManager.package] : []),
  ].join(' ')}`,
  ...(options.packageManager.kind === 'global'
    ? ['-e', `GTB_GLOBAL_PACKAGE=${options.packageManager.spec}`]
    : []),
  ...(options.outputs.kind === 'copy'
    ? ['-e', `GTB_TERMUX_OUTPUTS=${options.outputs.paths.join(' ')}`]
    : []),
  ...(options.setup.kind === 'script' ? ['-e', `GTB_TERMUX_SETUP=${options.setup.path}`] : []),
  ...(options.install.length === 0
    ? []
    : ['-e', `GTB_TERMUX_INSTALL=${options.install.join(' ')}`]),
];

/**
 * The host's variables the container gets, by name: `CI`, which tools inside
 * read to behave as they would on the runner, and every turbo setting, which
 * carries a remote cache's address and credentials. Nothing else crosses, so a
 * secret in the host's environment stays out of the container.
 */
export const forwardedVariables = (env: NodeJS.ProcessEnv): readonly string[] =>
  Object.entries(env)
    .filter(([name, value]) => value !== undefined && (name === 'CI' || name.startsWith('TURBO_')))
    .map(([name]) => name)
    .toSorted(localeComparer);

/*
 * A turbo cache on the host's localhost, as caching-for-turbo serves one on a
 * runner, is reachable only from the host's network.
 */
const network = (forward: readonly string[]): readonly string[] =>
  forward.includes('TURBO_API') ? ['--network', 'host'] : [];

/**
 * Whether the run leaves outputs to copy back, and so needs a container that
 * outlives the command, under a name to copy them from.
 */
export type OutputsPlan =
  | { readonly kind: 'copy'; readonly name: string; readonly paths: readonly string[] }
  | { readonly kind: 'none' };

/*
 * How the container is kept: removed once it exits, or named and left for
 * the host to copy outputs from and then remove.
 */
const lifetime = (outputs: OutputsPlan): readonly string[] =>
  outputs.kind === 'copy' ? ['--name', outputs.name] : ['--rm'];

/**
 * A repository script the container sources before the command, if any.
 */
export type SetupPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'script'; readonly path: string };

/**
 * Inputs to {@link planContainerRun}.
 */
export interface ContainerRunOptions {
  readonly command: readonly string[];
  /**
   * Host variables passed through by name, from {@link forwardedVariables}.
   */
  readonly forward: readonly string[];
  /**
   * The frozen install to run before the command, from {@link planInstall};
   * empty for none.
   */
  readonly install: readonly string[];
  readonly outputs: OutputsPlan;
  readonly packageManager: PackageManagerSetup;
  readonly packages: readonly string[];
  readonly setup: SetupPlan;
  readonly tag: string;
}

/**
 * The `docker` arguments that run `command` in termux-docker over a tree
 * streamed to its stdin.
 *
 * `--user system` is what lets `-e` variables arrive: started as root, the
 * image's entrypoint drops to that user through `su … env -i`, discarding
 * them, while started as `system` it runs the command directly. `--init`
 * reaps the orphans a command leaves, which Android's init would on a
 * device. The image needs no `--privileged`.
 */
export const planContainerRun = (options: ContainerRunOptions): readonly string[] => [
  'run',
  ...lifetime(options.outputs),
  '-i',
  '--init',
  '--user',
  'system',
  ...network(options.forward),
  '-e',
  termuxExec,
  ...miseSettings.flatMap(setting => ['-e', setting]),
  ...scriptVariables(options),
  ...options.forward.flatMap(name => ['-e', name]),
  `${image}:${options.tag}`,
  'sh',
  '-c',
  containerScript,
  'gtb-termux',
  containerWorkDir,
  ...options.command,
];

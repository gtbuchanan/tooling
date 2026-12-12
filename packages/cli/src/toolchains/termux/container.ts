import { localeComparer } from '#src/core/sort.js';

/**
 * The Termux userland image. Its tags name the architecture it runs on.
 */
export const image = 'termux/termux-docker';

/**
 * Where the container unpacks the streamed tree and runs the command.
 */
export const containerWorkDir = '/data/data/com.termux/files/home/work';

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

/**
 * The container side, in POSIX sh because a fresh container has no gtb to
 * run. It unpacks the tar on stdin into the directory named by its first
 * argument, provisions the container, then runs the rest of its arguments as
 * the command from there.
 *
 * It reads its configuration from the environment: `GTB_TERMUX_PACKAGES`,
 * the space-separated packages to install, `GTB_GLOBAL_PACKAGE`, a package
 * manager to install from npm, if any, and `GTB_TERMUX_OUTPUTS`, the space-separated
 * paths to copy out once the command ends.
 *
 * - The tree is unpacked first, before anything else can read stdin.
 * - With no mirror chosen, pkg picks one at random from every mirror Termux
 *   lists, and some time out or answer 404. The default mirror, a Cloudflare
 *   cache of the official repository, avoids those.
 * - The image's own packages are upgraded before the install, since they
 *   date from its weekly build and Termux supports no partial upgrade. A
 *   package rebuilt against a new library soname but depending on that
 *   library unversioned would otherwise install beside the image's old copy
 *   and fail to link, as a git built against OpenSSL 4 once did. A config
 *   file changed locally, such as `chosen_mirrors`, keeps its local copy
 *   rather than stopping the upgrade to ask.
 * - A mirror can still be caught mid-update, serving a package list that no
 *   longer matches its index. That clears once the cache catches up, so the
 *   upgrade, which updates the index first, and the install are retried
 *   together, with a growing wait; retrying only the install would reuse the
 *   stale index. Output is shown only when the last attempt fails.
 * - Recommended packages stay out: a package pulled in that way can fail the
 *   whole install, as an `openssh` build git recommends once did, answered
 *   with a 404 by two mirrors in a row.
 * - The tree gets a repository of its own. turbo works out a task's inputs
 *   through git, and without one hashes every file, the `node_modules` each
 *   install rewrites among them, so nothing spanning the root would hit its
 *   cache.
 * - The outputs directory exists from the start, so a run that fails before
 *   the command, in the install say, still leaves something to copy out.
 * - The outputs are copied to {@link containerOutputsDir} whether the command
 *   passed or failed, since a failed run's test results are the ones worth
 *   reading, and the script then exits with the command's code. Each output
 *   is left unquoted, so the shell expands globs in it from the tree's root.
 */
export const containerScript = `set -eu
work=$1
shift
out="$work-outputs"
mkdir -p "$work" "$out"
tar -C "$work" -xf -
cd "$work"

ln -s "$PREFIX/etc/termux/mirrors/default" "$PREFIX/etc/termux/chosen_mirrors"
log=$(mktemp)
attempt=1
until {
  pkg upgrade -y -o Dpkg::Options::=--force-confdef \\
    -o Dpkg::Options::=--force-confold &&
    pkg install -y --no-install-recommends $GTB_TERMUX_PACKAGES
} >"$log" 2>&1; do
  if [ "$attempt" -ge 4 ]; then
    cat "$log" >&2
    echo "gtb termux: package install failed $attempt times; giving up" >&2
    exit 1
  fi
  echo "gtb termux: package install failed; retrying in $((attempt * 30))s" >&2
  sleep $((attempt * 30))
  attempt=$((attempt + 1))
done

if [ -n "\${GTB_GLOBAL_PACKAGE:-}" ]; then
  npm install -g "$GTB_GLOBAL_PACKAGE" >"$log" 2>&1 || { cat "$log" >&2; exit 1; }
fi

git init -q
git add -A
git -c user.name=gtb -c user.email=gtb@localhost -c commit.gpgsign=false \\
  commit -q --no-verify -m 'Snapshot of the tree under test'

status=0
"$@" || status=$?

for match in \${GTB_TERMUX_OUTPUTS:-}; do
  [ -e "$match" ] || continue
  mkdir -p "$out/$(dirname "$match")"
  cp -R "$match" "$out/$(dirname "$match")/"
done

exit "$status"
`;

/**
 * Where the container script leaves the outputs it was asked for, at the same
 * paths they had under {@link containerWorkDir}.
 */
export const containerOutputsDir = `${containerWorkDir}-outputs`;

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

/**
 * The packages every container gets: node and npm for the workspace, git for
 * the snapshot repository turbo hashes through, jq for scripts, and mise for
 * repositories whose tasks run through it.
 */
export const basePackages: readonly string[] = ['git', 'jq', 'mise', 'nodejs', 'npm'];

/**
 * How the container gets the repository's package manager: `bundled` when
 * it comes with Node.js, as npm does, and `global` when npm installs it, by
 * the `spec` given to `npm install -g`.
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
 * Inputs to {@link planContainerRun}.
 */
export interface ContainerRunOptions {
  readonly command: readonly string[];
  /**
   * Host variables passed through by name, from {@link forwardedVariables}.
   */
  readonly forward: readonly string[];
  readonly outputs: OutputsPlan;
  readonly packageManager: PackageManagerSetup;
  readonly packages: readonly string[];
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

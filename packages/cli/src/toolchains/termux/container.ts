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
 * The container side: unpacks the tar on stdin into the directory named by
 * its first argument, then runs the rest as the command from there. POSIX sh,
 * since a fresh container has no gtb to run.
 */
export const containerScript = `set -eu
mkdir -p "$1"
tar -C "$1" -xf -
cd "$1"
shift
exec "$@"
`;

/*
 * termux-exec ships in the image, but its postinst can't arm it in a
 * container: it reads an Android build property getprop doesn't answer there.
 */
const termuxExec = 'LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec.so';

/**
 * Inputs to {@link planContainerRun}.
 */
export interface ContainerRunOptions {
  readonly command: readonly string[];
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
  '--rm',
  '-i',
  '--init',
  '--user',
  'system',
  '-e',
  termuxExec,
  `${image}:${options.tag}`,
  'sh',
  '-c',
  containerScript,
  'gtb-termux',
  containerWorkDir,
  ...options.command,
];

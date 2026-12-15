import path from 'node:path';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { readProbe } from '#src/core/probe.js';
import { type TaskPath, fromRoot } from '#src/tasks/leaf.js';
import type { CommandOverride } from '#src/tasks/toolchain.js';
import { type Crate, cargoMetadata } from '#src/toolchains/rust/metadata.js';

/*
 * The target directory as a POSIX path from the repository root, or none
 * where it sits outside the repository, which a runner can't cache from.
 */
const rootTargetDirectory = (rootDir: string, targetDirectory: string): string | undefined => {
  const relative = path.relative(rootDir, targetDirectory);
  const isOutside = relative === '..' || relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative);

  return isOutside ? undefined : path.posix.join(...relative.split(path.sep));
};

// Each binary as cargo writes it on every platform: bare, and with Windows' `.exe`
const binaryOutputs = (releaseDir: string, binaries: readonly string[]): readonly TaskPath[] =>
  binaries.flatMap((binary) => {
    const file = path.posix.join(releaseDir, binary);

    return [fromRoot(file), fromRoot(`${file}.exe`)];
  });

const releaseBuild = (releaseDir: string, { binaries, name }: Crate): CommandOverride => ({
  command: ['cargo', 'build', '--release', '--locked', `--package=${name}`],
  outputs: binaryOutputs(releaseDir, binaries),
  package: name,
  task: 'build',
});

/**
 * The `build` overrides that compile each crate with a binary target for
 * release and cache its binaries, so a repository that installs them can
 * take them from turbo. turbo's own `build` is a dev build with nothing to
 * restore. A crate without a binary keeps it, and so does every crate where
 * cargo metadata failed or builds outside the repository, since a cache hit
 * there would restore no binary.
 *
 * The override keeps the `build` name, which turbo maps to Cargo, because
 * turbo hashes the toolchain and Cargo's environment only for those names: a
 * task of gtb's own would replay a binary built under other `RUSTFLAGS`.
 */
export const releaseBuildOverrides = ({
  root,
  rootDir,
}: WorkspaceDiscovery): readonly CommandOverride[] => {
  const metadata = readProbe(root.probes, cargoMetadata);
  if (metadata.kind !== 'resolved') {
    return [];
  }

  const targetDir = rootTargetDirectory(rootDir, metadata.targetDirectory);
  if (targetDir === undefined) {
    return [];
  }

  const releaseDir = path.posix.join(targetDir, 'release');

  return metadata.crates
    .filter(({ binaries }) => binaries.length > 0)
    .map(crate => releaseBuild(releaseDir, crate));
};

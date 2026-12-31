import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { gunzipSync } from 'fflate';
import { vi } from 'vitest';
import type {
  BinaryArchive,
  Generator,
  IncludedFile,
} from '#src/toolchains/rust/binary-archive.js';
import type { BinaryPackDeps } from '#src/toolchains/rust/commands/pack-binaries.js';
import type { CargoMetadata, Crate } from '#src/toolchains/rust/metadata.js';
import { createTempDir } from '#test/helpers.js';

/**
 * A Linux host target.
 */
export const linux = 'x86_64-unknown-linux-gnu';

/**
 * A Windows host target.
 */
export const windows = 'x86_64-pc-windows-msvc';

/**
 * A macOS target, which a Linux host cross-builds.
 */
export const macos = 'aarch64-apple-darwin';

/**
 * A crate's archive of `bins` for `targets`, with `include`d and `generate`d
 * files.
 */
export const archived = (
  bins: readonly string[],
  include: readonly IncludedFile[] = [],
  generate: readonly Generator[] = [],
  targets: readonly string[] = [linux],
): BinaryArchive => ({ bins, generate, include, kind: 'archived', targets });

/**
 * A crate archiving one binary named as it is, unless `overrides` says otherwise.
 */
export const crateOf = (overrides: Partial<Crate> = {}): Crate => {
  const name = build.packageName();

  return {
    archive: archived([name]),
    binaries: [name],
    isCratesIoPublishable: true,
    name,
    version: build.semverVersion(),
    ...overrides,
  };
};

/**
 * Metadata resolving `crates`, built into `targetDirectory`.
 */
export const resolved = (
  crates: readonly Crate[],
  targetDirectory = '/fake/target',
): CargoMetadata => ({ crates, kind: 'resolved', targetDirectory });

const decoder = new TextDecoder();

// The line cargo's JSON messages report a built binary with
const artifactLine = (executable: string): string =>
  JSON.stringify({ executable, reason: 'compiler-artifact', target: { kind: ['bin'] } });

/**
 * Writes each binary, holding its name, and reports it as cargo does.
 * Synchronous, since the suite's mock reset after a concurrent test can
 * land while a fake cargo awaits.
 */
export const writeBinaries = (dir: string, bins: readonly string[]): string => {
  mkdirSync(dir, { recursive: true });
  for (const bin of bins) {
    writeFileSync(path.join(dir, bin), bin);
  }

  return bins.map(bin => artifactLine(path.join(dir, bin))).join('\n');
};

/**
 * A fake cargo run, printing what `run` returns.
 */
export const cargoPrinting = async (run: () => string): Promise<string> => {
  await Promise.resolve();

  return run();
};

/**
 * A fake generator run that exits with `exitCode`, printing `stdout`.
 */
export const binaryPrinting = async (stdout: string, exitCode = 0, stderr = '') => {
  await Promise.resolve();

  return { exitCode, stderr, stdout };
};

// Where cargo writes a release build, in a directory of its own for an explicit --target
const releaseDirOf = (targetDirectory: string, args: readonly string[]): string => {
  const target = args.find(arg => arg.startsWith('--target='))?.slice('--target='.length);

  return target === undefined
    ? path.join(targetDirectory, 'release')
    : path.join(targetDirectory, target, 'release');
};

// The binaries a cargo run names with --bin, under their names on `target`
const binsOf = (args: readonly string[], target: string): readonly string[] => {
  const suffix = target.includes('-windows-') ? '.exe' : '';

  return args
    .filter(arg => arg.startsWith('--bin='))
    .map(arg => `${arg.slice('--bin='.length)}${suffix}`);
};

/**
 * A fake cargo writing each binary a run names with --bin where the real one
 * would, holding its name, for the host or the target the run names.
 */
export const fakeCargo = (
  targetDirectory: string,
  hostTarget = linux,
): BinaryPackDeps['runCargo'] => async args => cargoPrinting(() => {
  const target = args.find(arg => arg.startsWith('--target='))?.slice('--target='.length);

  return writeBinaries(releaseDirOf(targetDirectory, args), binsOf(args, target ?? hostTarget));
});

/**
 * A workspace in a temporary directory packing `target`, whose fake cargo
 * writes each binary a run names where the real one would.
 */
export const workspaceDeps = (
  crates: readonly Crate[],
  extra: readonly string[] = [],
  target = linux,
) => {
  const dir = createTempDir();
  const targetDirectory = path.join(dir, 'target');
  const runCargo = vi.fn<BinaryPackDeps['runCargo']>(fakeCargo(targetDirectory));
  const runBinary = vi.fn<BinaryPackDeps['runBinary']>(async () => binaryPrinting(''));
  const deps: BinaryPackDeps = {
    dir,
    extra,
    hostTarget: linux,
    metadata: resolved(crates, targetDirectory),
    runBinary,
    runCargo,
    target,
  };

  return { deps, dir, runBinary, runCargo };
};

/**
 * Where `runBinaryPack` writes `crate`'s gzipped tar for `target` under `dir`.
 */
export const destinationOf = (dir: string, { name, version }: Crate, target = linux): string =>
  path.join(dir, 'dist', 'packages', 'binaries', `${name}-${version}-${target}.tar.gz`);

/**
 * The names and contents in a gzipped tar, read by ustar's name and size fields.
 */
export const tarContents = (file: string): Readonly<Record<string, string>> => {
  const tar = gunzipSync(readFileSync(file));
  const contents: Record<string, string> = {};
  for (let offset = 0; tar[offset] !== 0;) {
    const name = decoder.decode(tar.subarray(offset, offset + 100)).replace(/\0.*$/sv, '');
    const size = Number.parseInt(decoder.decode(tar.subarray(offset + 124, offset + 135)), 8);
    contents[name] = decoder.decode(tar.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }

  return contents;
};

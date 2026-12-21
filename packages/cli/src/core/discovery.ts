import { statSync } from 'node:fs';
import path from 'node:path';
import { type Agent, detect } from 'package-manager-detector';
import { type Capability, listDirectory } from '#src/core/capability.js';
import { generateTaskPrefix } from '#src/core/layout.js';
import type { Manifest } from '#src/core/manifest.js';
import { type Probe, type ProbeResults, collectProbes } from '#src/core/probe.js';
import { localeComparer } from '#src/core/sort.js';
import {
  type PackageGlob,
  type ResolveWorkspaceOptions,
  readParsedManifest,
  resolveWorkspace,
} from '#src/core/workspace.js';

/**
 * A workspace package (or the workspace root) as discovery found it.
 */
export interface WorkspacePackage {
  /**
   * The capabilities its toolchains declared that hold in the package.
   */
  readonly capabilities: ReadonlySet<Capability>;
  /**
   * Package directory path.
   */
  readonly dir: string;
  /**
   * Names of `generate:*` scripts found in package.json.
   */
  readonly generateScripts: readonly string[];
  /**
   * The package's `package.json`, or `{}` when it has none. A toolchain reads
   * what it needs of it in a function beside the capabilities it declares.
   */
  readonly manifest: Manifest;
  /**
   * Manifest `name` (scoped, as declared), falling back to the directory
   * basename when the manifest declares none. Prefer this over the basename
   * for anything that gets committed: a package's directory name is a
   * property of the checkout (worktrees and clones rename it), while its
   * manifest name is stable across every checkout.
   */
  readonly name: string;
}

/*
 * The files mise reads a project's config and lockfile from, sorted. A
 * `.local` variant is one developer's override and stays out, so it cannot
 * move the cache for everyone else.
 */
const miseFileCandidates = [
  '.config/mise.lock',
  '.config/mise.toml',
  '.config/mise/config.toml',
  '.mise.toml',
  'mise.lock',
  'mise.toml',
] as const;

// The files hk reads a project's config from, sorted. `hk.local.pkl` stays out like mise's.
const hkFileCandidates = ['.config/hk.pkl', 'hk.pkl'] as const;

/**
 * Where the `gtb` the generated scripts and mise tasks run comes from.
 *
 * - `workspace`: the repository vendoring the CLI, which runs it from the
 *   source in `dir` rather than an installed copy.
 * - `dependency`: a root depending on `@gtbuchanan/cli`, which runs the copy
 *   pnpm installed.
 * - `path`: neither, as in an hk-only adopter, which runs whatever `gtb` is on
 *   PATH (mise's `npm:` backend) and has no build for gtb to drive.
 *
 * Each carries the package manager that installed the workspace, which runs
 * its package scripts whichever way gtb comes.
 */
export type CliSource =
  | { readonly dir: string; readonly kind: 'workspace'; readonly packageManager: Agent | undefined }
  | { readonly kind: 'dependency'; readonly packageManager: Agent | undefined }
  | { readonly kind: 'path'; readonly packageManager: Agent | undefined };

/**
 * What the workspace root holds as the root, apart from any package. A
 * single-package repo lists its root among `packages` too, which is where its
 * manifest, name and package capabilities are read from.
 */
export interface WorkspaceRoot {
  /**
   * The capabilities its toolchains declared that hold at the root, which
   * decide its own `//#` tasks.
   */
  readonly capabilities: ReadonlySet<Capability>;
  /**
   * The hk config files present at the root, as sorted POSIX paths relative
   * to it.
   */
  readonly hkFiles: readonly string[];
  /**
   * The root's `package.json`, or `{}` when it has none, as in a repository
   * that runs gtb from mise with no Node project of its own.
   */
  readonly manifest: Manifest;
  /**
   * The mise config and lockfiles present at the root, as sorted POSIX paths
   * relative to it. They pin the toolchain every task runs on.
   */
  readonly miseFiles: readonly string[];
  /**
   * The root manifest's `name`, or the directory basename where it declares
   * none. The root is a workspace project of its own, so a package's
   * `workspace:` specifier can name it.
   */
  readonly name: string;
  /**
   * What each probe discovery was given collected at the root, read back
   * with `readProbe`.
   */
  readonly probes: ProbeResults;
}

/**
 * Full workspace discovery result.
 */
export interface WorkspaceDiscovery {
  readonly cli: CliSource;
  /**
   * Whether a pnpm-workspace.yaml was found.
   */
  readonly isMonorepo: boolean;
  /**
   * The packages matched by the workspace globs.
   */
  readonly packages: readonly WorkspacePackage[];
  /**
   * The `packages` globs from pnpm-workspace.yaml, each with the package
   * directories it matched. Empty in single-package mode.
   */
  readonly packageGlobs: readonly PackageGlob[];
  readonly root: WorkspaceRoot;
  /**
   * Workspace root directory.
   */
  readonly rootDir: string;
}

const isFile = (file: string): boolean =>
  statSync(file, { throwIfNoEntry: false })?.isFile() === true;

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

// A directory with no package.json has an empty manifest; a broken one is an error
const parseManifest = (dir: string): Manifest => {
  try {
    return readParsedManifest(dir);
  } catch (error) {
    if (isMissing(error)) {
      return {};
    }
    throw error;
  }
};

const mergeDeps = (manifest: Manifest): Record<string, string> => ({
  ...manifest.dependencies,
  ...manifest.devDependencies,
});

const cliPackageName = '@gtbuchanan/cli';

/*
 * A `workspace:` dependency counts only beside the package it links, which is
 * what gives the source a directory to run from.
 */
const locateCli = (
  rootManifest: Manifest,
  packages: readonly WorkspacePackage[],
  packageManager: Agent | undefined,
): CliSource => {
  const specifier = mergeDeps(rootManifest)[cliPackageName];
  const vendored = packages.find(pkg => pkg.name === cliPackageName);
  if (vendored !== undefined && specifier?.startsWith('workspace:') === true) {
    return { dir: vendored.dir, kind: 'workspace', packageManager };
  }

  return { kind: specifier === undefined ? 'path' : 'dependency', packageManager };
};

/*
 * The package manager that installed the workspace, from its lockfile or
 * its package.json `packageManager` or `devEngines` field, looking no
 * further up than the workspace root, so a lockfile in a parent directory
 * never decides how this repository runs gtb.
 */
const detectPackageManager = async (rootDir: string): Promise<Agent | undefined> => {
  const detected = await detect({ cwd: rootDir, stopDir: rootDir });

  return detected?.agent;
};

const collectGenerateScripts = (manifest: Manifest): readonly string[] =>
  Object.keys(manifest.scripts ?? {})
    .filter(name => name.startsWith(generateTaskPrefix))
    .toSorted(localeComparer);

const detectCapabilities = (
  dir: string,
  manifest: Manifest,
  capabilities: readonly Capability[],
): ReadonlySet<Capability> => {
  const source = { ...listDirectory(dir), manifest };

  return new Set(capabilities.filter(capability => capability.detect(source)));
};

const buildPackage = (
  dir: string,
  manifest: Manifest,
  capabilities: readonly Capability[],
): WorkspacePackage => {
  return {
    capabilities: detectCapabilities(dir, manifest, capabilities),
    dir,
    generateScripts: collectGenerateScripts(manifest),
    manifest,
    name: manifest.name ?? path.basename(dir),
  };
};

/**
 * Discovers a single package directory, detecting `capabilities` in it.
 */
export const discoverPackage = (
  dir: string,
  capabilities: readonly Capability[],
): WorkspacePackage => buildPackage(dir, parseManifest(dir), capabilities);

/**
 * Options for {@link discoverWorkspace}.
 */
export interface DiscoverWorkspaceOptions extends ResolveWorkspaceOptions {
  /**
   * What to look for, which is every toolchain's. Required, so a caller
   * cannot discover a workspace in which nothing ever holds.
   */
  readonly capabilities: readonly Capability[];
  /**
   * What to collect at the root, which is every toolchain's. Optional, since
   * reading a probe left out throws rather than finding nothing.
   */
  readonly probes?: readonly Probe<unknown>[];
}

/**
 * Discovers every package of a workspace, and its root.
 */
export const discoverWorkspace = async (
  { capabilities, probes = [], ...options }: DiscoverWorkspaceOptions,
): Promise<WorkspaceDiscovery> => {
  const ctx = resolveWorkspace(options);
  const isMonorepo = ctx.packageDirs.length > 1 ||
    ctx.packageDirs[0] !== ctx.rootDir;
  const rootManifest = parseManifest(ctx.rootDir);
  const packages = ctx.packageDirs.map(dir => buildPackage(dir, parseManifest(dir), capabilities));

  const presentAtRoot = (candidates: readonly string[]): readonly string[] =>
    candidates.filter(file => isFile(path.join(ctx.rootDir, file)));
  const rootCapabilities = detectCapabilities(ctx.rootDir, rootManifest, capabilities);
  const miseFiles = presentAtRoot(miseFileCandidates);

  return {
    cli: locateCli(rootManifest, packages, await detectPackageManager(ctx.rootDir)),
    isMonorepo,
    packages,
    packageGlobs: ctx.packageGlobs,
    root: {
      capabilities: rootCapabilities,
      hkFiles: presentAtRoot(hkFileCandidates),
      manifest: rootManifest,
      miseFiles,
      name: rootManifest.name ?? path.basename(ctx.rootDir),
      probes: await collectProbes(probes, {
        capabilities: rootCapabilities,
        dir: ctx.rootDir,
        miseFiles,
      }),
    },
    rootDir: ctx.rootDir,
  };
};

/**
 * Whether gtb drives the workspace's build, which only a root depending on
 * `@gtbuchanan/cli` does (a self-hosted root included). An hk-only adopter
 * runs gtb from mise for its hooks and owns whatever build config it has, so
 * the steps that generate turbo, scripts and tsconfigs leave it alone.
 */
export const isGtbBuild = ({ cli }: Pick<WorkspaceDiscovery, 'cli'>): boolean =>
  cli.kind !== 'path';

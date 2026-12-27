import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { faker } from '@faker-js/faker';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import type { Capability } from '#src/core/capability.js';
import {
  type CliSource,
  type WorkspaceDiscovery,
  type WorkspacePackage,
  discoverWorkspace,
} from '#src/core/discovery.js';
import { mergePackageScripts, sortKeysDeep, writeJsonFile } from '#src/core/file-writer.js';
import { type Logger, createLogger } from '#src/core/logger.js';
import { ManifestSchema, unscopedName } from '#src/core/manifest.js';
import type { ProbeResults } from '#src/core/probe.js';
import { UnknownRecord } from '#src/core/schemas.js';
import { githubReleaseDeps } from '#src/release/github-release.js';
import type { ReleaseDeps } from '#src/release/releases.js';
import { capabilities, leaves } from '#src/toolchains/index.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { type CargoMetadata, cargoMetadata } from '#src/toolchains/rust/metadata.js';
import {
  generatePackageScripts,
  generateRootScripts,
  generateTurboJson,
} from '#src/toolchains/turbo/config.js';
import {
  generateTsconfigBase,
  planTsconfigs,
  tsconfigBaseFileName,
} from '#src/toolchains/typescript/tsconfig.js';
import { turboContext } from '#test/turbo-context.js';

/**
 * Creates an isolated temp directory for test fixtures.
 */
export const createTempDir = (): string =>
  mkdtempSync(path.join(tmpdir(), 'gtb-test-'));

/**
 * A capturing logger plus accessors for the buffered stdout/stderr text.
 */
export interface CapturedLogger {
  readonly logger: Logger;
  readonly out: () => string;
  readonly err: () => string;
}

const captureSink = (chunks: string[]): NodeJS.WritableStream =>
  new Writable({
    write: (chunk, _enc, cb) => {
      chunks.push(String(chunk));
      cb();
    },
  });

/**
 * Buffers everything written through the Logger so concurrent tests can
 * assert on the output without sharing console state.
 */
export const captureLogger = (): CapturedLogger => {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  return {
    logger: createLogger({
      stderr: captureSink(stderrChunks),
      stdout: captureSink(stdoutChunks),
    }),
    out: () => stdoutChunks.join(''),
    err: () => stderrChunks.join(''),
  };
};

/**
 * A single stubbed command invocation.
 */
export interface StubCall {
  readonly args: readonly string[];
  readonly command: string;
}

/**
 * Options for {@link stubGithubReleaseDeps}.
 */
export interface GithubReleaseStubOptions {
  /**
   * Tags `gh release list` reports as already released.
   */
  readonly existingTags?: readonly string[];
  /**
   * When set, `gh release list` fails with this stderr instead of listing.
   */
  readonly listStderr?: string;
  readonly logger?: Logger;
  /**
   * Tags whose `gh release create` fails, mapped to the stderr it emits.
   */
  readonly rejectedTags?: Readonly<Record<string, string>>;
}

/**
 * Injected deps plus accessors over the gh calls they recorded.
 */
export interface GithubReleaseStub {
  readonly createCalls: () => readonly StubCall[];
  readonly deps: ReleaseDeps;
  readonly listCalls: () => readonly StubCall[];
  readonly sha: string;
}

const silentLogger = createLogger({
  stderr: new Writable({ write: (_chunk, _enc, cb) => { cb(); } }),
  stdout: new Writable({ write: (_chunk, _enc, cb) => { cb(); } }),
});

/**
 * Stubs the gh/git side of the release channels: `git rev-parse` answers with
 * a generated sha, `gh release list` reports {@link
 * GithubReleaseStubOptions.existingTags}, and `gh release create` succeeds
 * unless the tag is listed in `rejectedTags`. Shared by every release-channel
 * test so they exercise one fake of the real `execute` contract.
 */
export const stubGithubReleaseDeps = (
  options: GithubReleaseStubOptions & { cwd?: string } = {},
): GithubReleaseStub => {
  const calls: StubCall[] = [];
  const sha = faker.git.commitSha();
  const existingTags = options.existingTags ?? [];
  const rejectedTags = options.rejectedTags ?? {};
  const select = (args: readonly string[]) => {
    if (args[1] === 'list') {
      return options.listStderr === undefined
        ? { stdout: JSON.stringify(existingTags.map(tagName => ({ tagName }))) }
        : { exitCode: 1, stderr: options.listStderr };
    }
    const stderr = rejectedTags[args[2] ?? ''];

    return stderr === undefined
      ? { stdout: `https://github.com/o/r/releases/tag/${args[2] ?? ''}` }
      : { exitCode: 1, stderr };
  };
  const byCommand = (name: string) => () => calls.filter(call => call.args[1] === name);

  return {
    createCalls: byCommand('create'),
    deps: githubReleaseDeps({
      cwd: options.cwd ?? createTempDir(),
      execute: (command, args) => {
        calls.push({ args: [...args], command });

        return Promise.resolve({
          exitCode: 0,
          stderr: '',
          stdout: '',
          ...(command === 'git' ? { stdout: sha } : select(args)),
        });
      },
      logger: options.logger ?? silentLogger,
    }),
    listCalls: byCommand('list'),
    sha,
  };
};

/**
 * Writes generated tsconfigs for a discovered workspace.
 */
export const writeTsconfigs = (
  rootDir: string,
  packages: readonly WorkspacePackage[],
): void => {
  writeJsonFile(path.join(rootDir, tsconfigBaseFileName), generateTsconfigBase());
  for (const descriptor of planTsconfigs(rootDir, packages)) {
    writeJsonFile(descriptor.path, descriptor.generate());
  }
};

/**
 * Writes a JSON file to a directory.
 */
export const writeJson = (dir: string, name: string, data: unknown): void => {
  writeFileSync(path.join(dir, name), JSON.stringify(data));
};

/**
 * Scaffolds a repo that adopts only the hk preset: a TypeScript-flavoured root
 * manifest with no `@gtbuchanan/cli` dependency, an `hk.pkl` and a
 * `mise.toml`. Returns the root.
 */
export const createHkOnlyProject = (): string => {
  const root = createTempDir();
  writeJson(root, 'package.json', {
    devDependencies: {
      '@gtbuchanan/tsconfig': build.semverRange(),
      'typescript': build.semverRange(),
    },
    private: true,
  });
  writeFileSync(path.join(root, 'hk.pkl'), '');
  writeFileSync(path.join(root, 'mise.toml'), '[tools]\nnode = "24"\n');

  return root;
};

/**
 * A scaffolded temp monorepo containing one Pkl package.
 */
export interface PklWorkspace {
  /**
   * Unscoped package name (`hk-config`).
   */
  readonly name: string;
  /**
   * Absolute path of the Pkl package directory.
   */
  readonly pkgDir: string;
  /**
   * Repo URL minus scheme, e.g. `github.com/owner/repo`.
   */
  readonly repoPath: string;
  /**
   * Workspace root directory.
   */
  readonly root: string;
  /**
   * Pkl package version.
   */
  readonly version: string;
}

/**
 * Author-owned `PklProject` for a publishable monorepo Pkl package — the
 * `package {}` block with sync's `\(name)`/`\(version)` interpolation
 * templates. Byte-identical to what `patchPackageBlock` produces, so the
 * fixture round-trips through `gtb sync`/`verify` without drift.
 */
export const pklProjectSource = (
  { name, repoPath, version }: { name: string; repoPath: string; version: string },
): string => {
  const basename = String.raw`\(name)@\(version)`;

  return [
    'amends "pkl:Project"',
    '',
    'package {',
    `  name = "${name}"`,
    `  version = "${version}"`,
    String.raw`  baseUri = "package://${repoPath}/\(name)"`,
    `  packageZipUrl = "https://${repoPath}/releases/download/${basename}/${basename}.zip"`,
    '}',
    '',
  ].join('\n');
};

/**
 * A scaffolded temp monorepo containing one published npm package.
 */
export interface NpmWorkspace {
  /**
   * Scoped package name (`@scope/pkg`).
   */
  readonly name: string;
  /**
   * Absolute path of the published package directory.
   */
  readonly pkgDir: string;
  /**
   * Workspace root directory.
   */
  readonly root: string;
  /**
   * Package version.
   */
  readonly version: string;
}

/**
 * Scaffolds a temp monorepo with a single published npm package.
 */
export const createNpmWorkspace = (): NpmWorkspace => {
  const root = createTempDir();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  writeJson(root, 'package.json', { name: build.packageName(), private: true });

  const name = build.scopedPackageName();
  const version = build.semverVersion();
  const pkgDir = path.join(root, 'packages', build.packageName());
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', {
    name,
    publishConfig: { directory: build.publishDirectory() },
    version,
  });

  return { name, pkgDir, root, version };
};

/**
 * Options for {@link createPklWorkspace}.
 */
export interface PklWorkspaceOptions {
  /**
   * Whether the Pkl package declares a `package {}` block (⇒ publishable).
   * `false` writes a block-less, deps-only `PklProject` — an internal package.
   * Defaults to `true`.
   */
  readonly publishable?: boolean;
}

/**
 * Scaffolds a temp monorepo with a single Pkl package and returns its facts.
 */
export const createPklWorkspace = (options: PklWorkspaceOptions = {}): PklWorkspace => {
  const root = createTempDir();
  const homepage = build.gitHubRepoUrl();
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  writeJson(root, 'package.json', { homepage, name: build.packageName(), private: true });

  const scopedName = build.scopedPackageName();
  const version = build.semverVersion();
  const pkgDir = path.join(root, 'packages', build.packageName());
  mkdirSync(pkgDir, { recursive: true });
  writeJson(pkgDir, 'package.json', { name: scopedName, version });
  writeFileSync(path.join(pkgDir, 'Defaults.pkl'), 'module Defaults\n');

  const name = unscopedName(scopedName);
  const repoPath = homepage.replace(/^https?:\/\//v, '');
  writeFileSync(
    path.join(pkgDir, 'PklProject'),
    options.publishable === false
      ? 'amends "pkl:Project"\n'
      : pklProjectSource({ name, repoPath, version }),
  );

  return { name, pkgDir, repoPath, root, version };
};

const TurboJsonSchema = v.looseObject({
  tasks: v.optional(UnknownRecord),
});

/**
 * Reads the tasks from a project's turbo.json.
 */
export const readTurboTasks = (root: string): Record<string, unknown> => {
  const raw: unknown = JSON.parse(readFileSync(path.join(root, 'turbo.json'), 'utf8'));
  const { tasks = {} } = v.parse(TurboJsonSchema, raw);
  return tasks;
};

/**
 * Reads the scripts from a package's package.json.
 */
export const readScripts = (pkgDir: string): Record<string, string> => {
  const raw: unknown = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const { scripts = {} } = v.parse(ManifestSchema, raw);
  return scripts;
};

/**
 * Initializes a fully valid project state (turbo.json, tsconfigs, scripts).
 */
export const initProject = async (root: string): Promise<void> => {
  const discovery = await discoverWorkspace({ capabilities, cwd: root });
  const turbo = turboContext(discovery);
  writeJsonFile(path.join(root, 'turbo.json'), sortKeysDeep(generateTurboJson(turbo)));
  writeTsconfigs(root, discovery.packages);
  mergePackageScripts(path.join(root, 'package.json'), generateRootScripts(turbo), true);

  for (const pkg of discovery.packages) {
    const scripts = generatePackageScripts(leaves, pkg, discovery.cli);
    const pkgPath = path.join(pkg.dir, 'package.json');
    const manifest = v.parse(ManifestSchema, JSON.parse(readFileSync(pkgPath, 'utf8')));
    writeJson(pkg.dir, 'package.json', {
      ...manifest,
      scripts: { ...manifest.scripts, ...scripts },
    });
  }
};

/**
 * A CLI on PATH in a workspace whose package manager discovery didn't find.
 */
export const cliOnPath: CliSource = { kind: 'path', packageManager: undefined };

export const makePackage = (
  overrides: Partial<WorkspacePackage> = {},
): WorkspacePackage => ({
  capabilities: new Set<Capability>(),
  dir: '/fake/pkg',
  generateScripts: [],
  manifest: {},
  name: 'pkg',
  ...overrides,
});

export interface MakeDiscoveryOverrides {
  /**
   * Overrides the root's capabilities (defaults to none).
   */
  readonly capabilities?: ReadonlySet<Capability>;
  /**
   * Overrides {@link WorkspaceDiscovery.cli} (defaults to `path`).
   */
  readonly cli?: CliSource;
  /**
   * Overrides the root's hk config files (defaults to none).
   */
  readonly hkFiles?: readonly string[];
  /**
   * Overrides the root's mise files (defaults to none).
   */
  readonly miseFiles?: readonly string[];
  /**
   * Overrides {@link WorkspaceDiscovery.isMonorepo} (defaults to more than
   * one package). Real discovery also reports a monorepo for a single
   * package under a `packages/*` glob, which no package count can express.
   */
  readonly isMonorepo?: boolean;
  /**
   * Overrides the probe results at the root (defaults to none collected).
   */
  readonly probes?: ProbeResults;
}

export const makeDiscovery = (
  packages: readonly WorkspacePackage[],
  overrides: MakeDiscoveryOverrides = {},
): WorkspaceDiscovery => {
  const {
    capabilities = new Set<Capability>(),
    cli = cliOnPath,
    hkFiles = [],
    isMonorepo = packages.length > 1,
    miseFiles = [],
    probes = new Map(),
  } = overrides;
  return {
    cli,
    isMonorepo,
    packages,
    packageGlobs: isMonorepo
      ? [{ dirs: packages.map(({ dir }) => dir), pattern: 'packages/*' }]
      : [],
    root: { capabilities, hkFiles, manifest: {}, miseFiles, name: 'root', probes },
    rootDir: '/fake/root',
  };
};

const noCrates: CargoMetadata = {
  crates: [],
  kind: 'resolved',
  targetDirectory: '/fake/root/target',
};

/**
 * The `makeDiscovery` overrides for a root Cargo workspace whose
 * `cargo metadata` reported no crates, which the Rust toolchain reads.
 */
export const cargoRoot = (): MakeDiscoveryOverrides => ({
  capabilities: new Set([cargoWorkspace]),
  probes: new Map([[cargoMetadata, noCrates]]),
});

/**
 * Two identical packages — the minimum `makeDiscovery` reads as a monorepo.
 */
export const monorepoOf = (
  overrides: Partial<WorkspacePackage> = {},
): readonly WorkspacePackage[] => [
  makePackage(overrides),
  makePackage(overrides),
];

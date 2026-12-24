import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import type { ExecResult } from '#src/core/process.js';
import type { CrateReleaseDeps } from '#src/release/crate-release.js';
import {
  type StubCall,
  captureLogger,
  createTempDir,
  stubGithubReleaseDeps,
  writeJson,
} from '#test/helpers.js';

export interface MetadataPackage {
  readonly name: string;
  /**
   * The crate's registries: absent for unrestricted, `[]` for
   * `publish = false`.
   */
  readonly publish?: readonly string[];
  readonly version?: string;
}

export interface MetadataOptions {
  readonly members: readonly MetadataPackage[];
  readonly others?: readonly MetadataPackage[];
  readonly root?: string;
}

export const defaultRoot = '/fake/root';

/* eslint-disable-next-line unicorn/no-null --
   cargo metadata reports an unrestricted crate's publish as null */
const unrestricted = null;

const packageId = (root: string, { name, version = '0.1.0' }: MetadataPackage): string =>
  `path+file://${root}/crates/${name}#${name}@${version}`;

// `cargo metadata` output for a workspace of `members`, listing `others` beside them
export const metadataOutput = (
  { members, others = [], root = defaultRoot }: MetadataOptions,
): string =>
  JSON.stringify({
    packages: [...members, ...others].map(pkg => ({
      id: packageId(root, pkg),
      manifest_path: path.join(root, 'crates', pkg.name, 'Cargo.toml'),
      name: pkg.name,
      publish: pkg.publish ?? unrestricted,
      targets: [],
      version: pkg.version ?? '0.1.0',
    })),
    target_directory: path.join(root, 'target'),
    workspace_members: members.map(pkg => packageId(root, pkg)),
  });

export interface CrateStubOptions {
  /**
   * Crates whose archive from `pack` differs from the one `cargo package`
   * builds.
   */
  readonly archiveDrift?: readonly string[];
  /**
   * Each crate's versions already in the index; a crate left out answers 404.
   */
  readonly indexed?: Readonly<Record<string, readonly string[]>>;
  readonly indexStatus?: number;
  readonly logger?: ReturnType<typeof captureLogger>['logger'];
  readonly members: readonly MetadataPackage[];
  readonly metadataExit?: number;
  readonly packageExit?: number;
  readonly publishExit?: number;
  /**
   * The stderr of each failing `cargo publish` run in turn, before the runs
   * after them succeed.
   */
  readonly publishFailures?: readonly string[];
  // Crates `pack` left no archive for
  readonly unpacked?: readonly string[];
}

export interface CrateStub {
  readonly cargoCalls: () => readonly StubCall[];
  readonly createCalls: () => readonly StubCall[];
  readonly deps: CrateReleaseDeps;
  readonly fetched: () => readonly string[];
}

// A repository whose root holds a virtual Cargo workspace
export const createCargoRoot = (): string => {
  const root = createTempDir();
  writeJson(root, 'package.json', { name: build.packageName(), private: true });
  writeFileSync(path.join(root, 'Cargo.toml'), '[workspace]\nmembers = ["crates/*"]\n');

  return root;
};

const archiveName = ({ name, version = '0.1.0' }: MetadataPackage): string =>
  `${name}-${version}.crate`;

const archiveContent = ({ name, version = '0.1.0' }: MetadataPackage): string =>
  `${name}@${version}`;

// The archives `pack` left in dist/packages/cargo, matching cargo's unless the options differ
const writePackedArchives = (root: string, options: CrateStubOptions): void => {
  const dir = path.join(root, 'dist', 'packages', 'cargo');
  mkdirSync(dir, { recursive: true });
  for (const member of options.members) {
    if (options.unpacked?.includes(member.name) === true) {
      continue;
    }
    const drift = options.archiveDrift?.includes(member.name) === true ? ' (drifted)' : '';
    writeFileSync(path.join(dir, archiveName(member)), `${archiveContent(member)}${drift}`);
  }
};

// Writes the archive of each crate a `cargo package` run names into cargo's target directory
const packageArchives = (
  root: string,
  members: readonly MetadataPackage[],
  args: readonly string[],
): void => {
  const dir = path.join(root, 'target', 'package');
  mkdirSync(dir, { recursive: true });
  for (const member of members) {
    if (args.includes(`--package=${member.name}`)) {
      writeFileSync(path.join(dir, archiveName(member)), archiveContent(member));
    }
  }
};

const indexBody = (name: string, versions: readonly string[]): string =>
  versions.map(vers => JSON.stringify({ name, vers, yanked: false })).join('\n');

/*
 * Answers cargo from the options and gh/git from the shared release stub,
 * and crates.io's index from `indexed`.
 */
export const stubCrateDeps = (root: string, options: CrateStubOptions): CrateStub => {
  const github = stubGithubReleaseDeps({
    cwd: root,
    ...(options.logger !== undefined && { logger: options.logger }),
  });
  const cargoCalls: StubCall[] = [];
  const fetched: string[] = [];
  const publishFailures = [...(options.publishFailures ?? [])];
  const publishResult = (): ExecResult => {
    const stderr = publishFailures.shift();

    return stderr === undefined
      ? { exitCode: options.publishExit ?? 0, stderr: 'publish failed', stdout: '' }
      : { exitCode: 101, stderr, stdout: '' };
  };
  const packageResult = (args: readonly string[]): ExecResult => {
    const exitCode = options.packageExit ?? 0;
    if (exitCode === 0) {
      packageArchives(root, options.members, args);
    }

    return { exitCode, stderr: 'package failed', stdout: '' };
  };
  const cargoResult = (args: readonly string[]): ExecResult => {
    if (args[0] === 'metadata') {
      return {
        exitCode: options.metadataExit ?? 0,
        stderr: 'metadata failed',
        stdout: metadataOutput({ members: options.members, root }),
      };
    }

    return args[0] === 'package' ? packageResult(args) : publishResult();
  };
  writePackedArchives(root, options);

  return {
    cargoCalls: () => cargoCalls,
    createCalls: github.createCalls,
    deps: {
      ...github.deps,
      execute: (command, args, executeOptions) => {
        if (command !== 'cargo') {
          return github.deps.execute(command, args, executeOptions);
        }
        cargoCalls.push({ args: [...args], command });

        return Promise.resolve(cargoResult(args));
      },
      fetch: (url) => {
        fetched.push(url);
        const name = url.split('/').at(-1) ?? '';
        const versions = options.indexed?.[name];
        const status = options.indexStatus ?? (versions === undefined ? 404 : 200);

        return Promise.resolve(new Response(
          status === 200 ? indexBody(name, versions ?? []) : '',
          { status },
        ));
      },
    },
    fetched: () => fetched,
  };
};

export const publishCalls = (stub: CrateStub): readonly StubCall[] =>
  stub.cargoCalls().filter(call => call.args[0] === 'publish');

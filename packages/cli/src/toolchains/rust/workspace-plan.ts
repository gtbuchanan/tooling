import { statSync } from 'node:fs';
import path from 'node:path';
import { isGtbBuild } from '#src/core/discovery.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { hasCargoWorkspaceName, readCargoManifest } from '#src/toolchains/rust/manifest.js';

const problem = (message: string): Finding => ({ kind: 'problem', message });

/*
 * turbo names the workspace's own package from the metadata and refuses
 * to run anything without it, so the flag sync turns on would fail every
 * run, JavaScript tasks included.
 */
const missingName = (rootDir: string): readonly Finding[] =>
  (hasCargoWorkspaceName(readCargoManifest(rootDir))
    ? []
    : [problem(
        `${rootDir}: Cargo.toml needs a [workspace.metadata] name, which turbo names ` +
        'the workspace by — every turbo run fails without one',
      )]);

/*
 * Every Cargo task gtb runs passes --locked, which fails without a lockfile
 * to hold cargo to, and turbo falls back to conservative hashing.
 */
const missingLockfile = (rootDir: string): readonly Finding[] =>
  (statSync(path.join(rootDir, 'Cargo.lock'), { throwIfNoEntry: false })?.isFile() === true
    ? []
    : [problem(
        `${rootDir}: Cargo.lock is missing — run cargo generate-lockfile and commit it, ` +
        'since every Cargo task runs with --locked',
      )]);

/**
 * Flags a root Cargo workspace turbo can't run, where gtb builds the
 * workspace. Each fix is an edit only the author can make, so each is a
 * problem rather than a write.
 */
export const planCargoWorkspace = ({ discovery }: PlanContext): readonly Finding[] =>
  (isGtbBuild(discovery) && discovery.root.capabilities.has(cargoWorkspace)
    ? [...missingName(discovery.rootDir), ...missingLockfile(discovery.rootDir)]
    : []);

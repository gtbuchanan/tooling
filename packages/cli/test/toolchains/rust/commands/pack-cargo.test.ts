import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it, vi } from 'vitest';
import {
  type CargoPackDeps,
  planCargoPack,
  runCargoPack,
} from '#src/toolchains/rust/commands/pack-cargo.js';
import type { CargoMetadata, Crate } from '#src/toolchains/rust/metadata.js';
import { createTempDir } from '#test/helpers.js';

const crateOf = (overrides: Partial<Crate> = {}): Crate => ({
  archive: { kind: 'none' },
  binaries: [],
  isCratesIoPublishable: true,
  name: build.packageName(),
  version: build.semverVersion(),
  ...overrides,
});

const resolved = (crates: readonly Crate[], targetDirectory = '/fake/target'): CargoMetadata =>
  ({ crates, kind: 'resolved', targetDirectory });

const argsOf = (metadata: CargoMetadata): readonly string[] => {
  const plan = planCargoPack(metadata);

  return plan.kind === 'run' ? plan.args : [];
};

describe.concurrent(planCargoPack, () => {
  /*
   * One cargo run over the crates, since only that verifies a crate
   * depending on a sibling crates.io doesn't hold yet, which cargo serves
   * from the archive it just built.
   */
  it('packages and verifies every crate bound for crates.io in one cargo run', ({ expect }) => {
    const [first, second] = [crateOf(), crateOf()];

    expect(argsOf(resolved([first, second]))).toStrictEqual([
      'package',
      '--locked',
      '--allow-dirty',
      '--registry',
      'crates-io',
      `--package=${first.name}`,
      `--package=${second.name}`,
    ]);
  });

  // cargo can't package a crate whose path dependency names no version, as an internal one may
  it('leaves a crate declaring publish = false out', ({ expect }) => {
    const internal = crateOf({ isCratesIoPublishable: false });
    const metadata = resolved([crateOf(), internal]);

    expect(argsOf(metadata)).not.toContain(`--package=${internal.name}`);
  });

  it('copies each crate\'s archive out of cargo\'s target directory', ({ expect }) => {
    const crate = crateOf();
    const archive = `${crate.name}-${crate.version}.crate`;

    expect(planCargoPack(resolved([crate], '/fake/target'))).toHaveProperty('archives', [{
      destination: path.join('dist', 'packages', 'cargo', archive),
      source: path.join('/fake/target', 'package', archive),
    }]);
  });

  it('packs nothing where no crate is bound for crates.io', ({ expect }) => {
    const plan = planCargoPack(resolved([crateOf({ isCratesIoPublishable: false })]));

    expect(plan).toStrictEqual({ kind: 'none' });
  });

  it('fails with cargo\'s reason where cargo metadata failed', ({ expect }) => {
    const message = build.packageName();

    expect(planCargoPack({ kind: 'failed', message })).toStrictEqual({ kind: 'failed', message });
  });

  it('fails where the root holds no Cargo workspace', ({ expect }) => {
    expect(planCargoPack({ kind: 'absent' }))
      .toStrictEqual({ kind: 'failed', message: 'the root holds no Cargo workspace' });
  });
});

/*
 * A workspace in a temporary directory whose fake cargo writes each of
 * `crates`' archives where the real one would.
 */
const workspaceDeps = (crates: readonly Crate[], extra: readonly string[] = []) => {
  const dir = createTempDir();
  const targetDirectory = path.join(dir, 'target');
  const runCargo = vi.fn<CargoPackDeps['runCargo']>(async () => {
    const packageDir = path.join(targetDirectory, 'package');
    mkdirSync(packageDir, { recursive: true });
    for (const { name, version } of crates) {
      writeFileSync(path.join(packageDir, `${name}-${version}.crate`), `${name}@${version}`);
    }
    await Promise.resolve();
  });
  const deps: CargoPackDeps = { dir, extra, metadata: resolved(crates, targetDirectory), runCargo };

  return { deps, dir, runCargo };
};

const destinationOf = (dir: string, { name, version }: Crate): string =>
  path.join(dir, 'dist', 'packages', 'cargo', `${name}-${version}.crate`);

describe.concurrent(runCargoPack, () => {
  it('runs cargo with the extra arguments after its own', async ({ expect }) => {
    const crate = crateOf();
    const extra = [`--jobs=${build.semverVersion()}`];
    const { deps, runCargo } = workspaceDeps([crate], extra);

    await runCargoPack(deps);

    expect(runCargo).toHaveBeenCalledWith([
      'package',
      '--locked',
      '--allow-dirty',
      '--registry',
      'crates-io',
      `--package=${crate.name}`,
      ...extra,
    ]);
  });

  it('leaves each crate\'s archive in dist/packages/cargo', async ({ expect }) => {
    const crate = crateOf();
    const { deps, dir } = workspaceDeps([crate]);

    await runCargoPack(deps);

    expect(readFileSync(destinationOf(dir, crate), 'utf8')).toBe(`${crate.name}@${crate.version}`);
  });

  // cargo's target directory keeps every version it ever packaged
  it('removes the archives an earlier run left', async ({ expect }) => {
    const { deps, dir } = workspaceDeps([crateOf()]);
    const stale = destinationOf(dir, crateOf());
    mkdirSync(path.dirname(stale), { recursive: true });
    writeFileSync(stale, '');

    await runCargoPack(deps);

    expect(existsSync(stale)).toBe(false);
  });

  it('fails where cargo metadata failed', async ({ expect }) => {
    const message = build.packageName();
    const { deps } = workspaceDeps([]);

    await expect(runCargoPack({ ...deps, metadata: { kind: 'failed', message } }))
      .rejects.toThrow(message);
  });

  it('runs no cargo where no crate is bound for crates.io', async ({ expect }) => {
    const { deps, runCargo } = workspaceDeps([crateOf({ isCratesIoPublishable: false })]);

    await runCargoPack(deps);

    expect(runCargo).not.toHaveBeenCalled();
  });
});

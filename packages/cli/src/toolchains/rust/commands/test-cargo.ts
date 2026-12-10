import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { defineCommand } from 'citty';
import { spawnSync } from 'cross-spawn';
import { run } from '#src/core/process.js';
import type { Report } from '#src/tasks/leaf.js';

/**
 * The `gtb task` subcommand a Cargo workspace's own `test` runs.
 */
export const testCargoName = 'test:cargo';

/**
 * The lcov report a Cargo workspace's coverage run writes, relative to the
 * workspace root.
 */
export const cargoCoverageReport: Report = {
  format: 'lcov',
  kind: 'coverage',
  path: 'dist/coverage/cargo/lcov.info',
};

/**
 * What `test:cargo` runs: cargo with these arguments, or nothing, with why.
 */
export type CargoTestPlan =
  | { readonly args: readonly string[]; readonly kind: 'run' }
  | { readonly kind: 'missing'; readonly message: string };

const installHint = 'cargo-llvm-cov is not installed, so the Cargo workspace\'s coverage ' +
  'can\'t run. Install it and rustup\'s llvm-tools-preview component, with mise ' +
  '(cargo-llvm-cov, and rust with components = "llvm-tools-preview") or with ' +
  '`cargo install cargo-llvm-cov` and `rustup component add llvm-tools-preview`.';

/**
 * How a Cargo workspace's tests run on `platform`: under coverage, writing
 * the declared lcov report. Termux's rust can't run instrumented binaries
 * (termux/termux-packages#34019), so Android runs them plainly instead.
 * Anywhere else a missing cargo-llvm-cov is reported rather than skipped,
 * since quietly running without coverage would leave Codecov stale.
 */
export const planCargoTest = (
  platform: NodeJS.Platform,
  hasLlvmCov: boolean,
  extra: readonly string[],
): CargoTestPlan => {
  if (platform === 'android') {
    return { args: ['test', '--workspace', '--locked', ...extra], kind: 'run' };
  }

  return hasLlvmCov
    ? {
        args: [
          'llvm-cov',
          '--workspace',
          '--locked',
          '--lcov',
          '--output-path',
          cargoCoverageReport.path,
          ...extra,
        ],
        kind: 'run',
      }
    : { kind: 'missing', message: installHint };
};

const hasCargoLlvmCov = (): boolean =>
  spawnSync('cargo', ['llvm-cov', '--version'], { stdio: 'ignore' }).status === 0;

/**
 * Runs the Cargo workspace's tests on `platform` from the workspace root,
 * under coverage where it can. Asks `hasLlvmCov` only where coverage could
 * run.
 */
export const runCargoTest = async (
  platform: NodeJS.Platform,
  extra: readonly string[],
  hasLlvmCov: () => boolean = hasCargoLlvmCov,
): Promise<void> => {
  const plan = planCargoTest(platform, platform !== 'android' && hasLlvmCov(), extra);
  if (plan.kind === 'missing') {
    throw new Error(plan.message);
  }

  mkdirSync(path.dirname(cargoCoverageReport.path), { recursive: true });
  await run('cargo', { args: plan.args });
};

/**
 * Runs the Cargo workspace's tests, under coverage where the platform allows
 * it, from the workspace root.
 */
export const testCargo = defineCommand({
  meta: {
    description: 'Run the Cargo workspace\'s tests, writing lcov coverage where it can',
    name: testCargoName,
  },
  run: async ({ rawArgs }) => runCargoTest(process.platform, rawArgs),
});

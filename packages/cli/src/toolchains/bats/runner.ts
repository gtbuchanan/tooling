import { mapConcurrent } from '#src/core/concurrency.js';
import type { Logger } from '#src/core/logger.js';
import type { ExecResult } from '#src/core/process.js';
import { type SuiteRun, failedSuites, suiteReport } from '#src/toolchains/bats/report.js';

/**
 * Inputs to {@link runSuites}.
 */
export interface RunSuitesOptions {
  readonly limit: number;
  readonly logger: Logger;
  /**
   * Runs one suite file to completion, resolving how it ended.
   */
  readonly runSuite: (file: string) => Promise<ExecResult>;
  readonly suites: readonly string[];
}

// What a shell reports for a command it couldn't start
const notStartedExitCode = 127;

const settle = async (run: Promise<ExecResult>): Promise<ExecResult> => {
  try {
    return await run;
  } catch (error) {
    return { exitCode: notStartedExitCode, stderr: String(error), stdout: '' };
  }
};

/**
 * Runs every suite, at most `limit` at once, logging each one's output as it
 * finishes, and rejects naming the suites that failed.
 * @remarks
 * A suite's output is logged whole rather than line by line: bats writes TAP,
 * and several streams interleaved would separate a failure from its
 * diagnostics. Each suite's start is logged as it happens instead, so a run
 * killed on a timeout still shows which suite never finished. Every suite runs
 * whatever the others do, one that can't start included, so one run reports
 * every failure.
 */
export const runSuites = async ({
  limit,
  logger,
  runSuite,
  suites,
}: RunSuitesOptions): Promise<void> => {
  const runs = await mapConcurrent(suites, limit, async (file): Promise<SuiteRun> => {
    logger.info(`# started ${file}`);
    const run: SuiteRun = { file, result: await settle(runSuite(file)) };
    logger.info(suiteReport(run));
    if (run.result.stderr !== '') {
      logger.error(run.result.stderr);
    }
    return run;
  });
  const failed = failedSuites(runs);
  if (failed.length > 0) {
    throw new Error(`bats suites failed: ${failed.join(', ')}`);
  }
};

/**
 * How many suites run at once: one per core, or one at a time where the
 * caller sets bats' own `BATS_NO_PARALLELIZE_ACROSS_FILES`.
 */
export const suiteLimit = (env: NodeJS.ProcessEnv, cores: number): number =>
  (env['BATS_NO_PARALLELIZE_ACROSS_FILES'] ?? '') === '' ? cores : 1;

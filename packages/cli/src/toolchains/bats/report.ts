import type { ExecResult } from '#src/core/process.js';

/**
 * One suite's run: the file and how it ended.
 */
export interface SuiteRun {
  readonly file: string;
  readonly result: ExecResult;
}

/**
 * A finished suite's stdout as one block, headed by its file.
 */
export const suiteReport = ({ file, result }: SuiteRun): string =>
  [`# ${file}`, result.stdout].filter(part => part !== '').join('\n');

/**
 * The files of the suites that failed, in run order.
 */
export const failedSuites = (runs: readonly SuiteRun[]): readonly string[] =>
  runs.filter(({ result }) => result.exitCode !== 0).map(({ file }) => file);

import { availableParallelism } from 'node:os';
import { defineCommand } from 'citty';
import { createLogger } from '#src/core/logger.js';
import { capture, execute } from '#src/core/process.js';
import { testBatsFastLeaf } from '#src/toolchains/bats/leaves.js';
import { runSuites, suiteLimit } from '#src/toolchains/bats/runner.js';
import { batsLibDirs, batsLibPath, batsScript, batsShell } from '#src/toolchains/bats/shell.js';
import { findSuites } from '#src/toolchains/bats/suites.js';

const testDir = 'test';

/**
 * Runs the package's bats suites under `test/`, one process per suite file and
 * up to one per core, with bats-support and bats-assert loadable through
 * `bats_load_library`.
 * @remarks
 * gtb schedules the files itself because bats' own `--jobs` hands them to GNU
 * parallel, which Git for Windows doesn't ship, and Windows is where a serial
 * run costs most: every subshell a suite starts is slow there. The caller's
 * arguments reach each suite's process, so an option that names one output
 * for the whole run, such as `--output` with a report formatter, is written
 * once per suite, and the output is a TAP stream per suite rather than one.
 */
export const testBatsFast = defineCommand({
  meta: {
    description: 'Run the bats suites under test/',
    name: testBatsFastLeaf.name,
  },
  run: async ({ rawArgs }) => {
    const shell = await batsShell(process.platform, async () => capture('git', ['--exec-path']));
    const script = batsScript();
    const env = {
      ...process.env,
      BATS_LIB_PATH: batsLibPath(process.platform, batsLibDirs(), process.env['BATS_LIB_PATH']),
    };
    await runSuites({
      limit: suiteLimit(process.env, availableParallelism()),
      logger: createLogger(),
      // A forward slash on every platform: bats splits a suite's path on it
      // to find the suite's directory, which `load` resolves against
      runSuite: async file =>
        execute(shell, [script, ...rawArgs, `${testDir}/${file}`], { env }),
      suites: findSuites(testDir),
    });
  },
});

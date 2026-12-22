import { defineCommand } from 'citty';
import { capture, run } from '#src/core/process.js';
import { testBatsFastLeaf } from '#src/toolchains/bats/leaves.js';
import { batsLibDirs, batsLibPath, batsScript, batsShell } from '#src/toolchains/bats/shell.js';

/**
 * Runs the package's bats suites under `test/`, with bats-support and
 * bats-assert loadable through `bats_load_library`.
 */
export const testBatsFast = defineCommand({
  meta: {
    description: 'Run the bats suites under test/',
    name: testBatsFastLeaf.name,
  },
  run: async ({ rawArgs }) => {
    const shell = await batsShell(process.platform, async () => capture('git', ['--exec-path']));
    await run(shell, {
      args: [batsScript(), '--recursive', 'test', ...rawArgs],
      env: {
        ...process.env,
        BATS_LIB_PATH: batsLibPath(process.platform, batsLibDirs(), process.env['BATS_LIB_PATH']),
      },
    });
  },
});

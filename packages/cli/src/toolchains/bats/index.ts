import type { Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/bats/capabilities.js';
import { testBatsFast } from '#src/toolchains/bats/commands/test-bats-fast.js';
import { testBatsFastLeaf } from '#src/toolchains/bats/leaves.js';

/**
 * The bats toolchain's `gtb task` subcommand, and what discovery detects for
 * it.
 */
export const batsToolchain: Toolchain = {
  detects: Object.values(capabilities),
  registrations: [{ command: testBatsFast, leaf: testBatsFastLeaf }],
};

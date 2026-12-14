import type { Toolchain } from '#src/tasks/toolchain.js';
import { planMiseFragment } from '#src/toolchains/mise/plan.js';
import { miseTasks } from '#src/toolchains/mise/tasks.js';

/**
 * What the mise toolchain keeps in the workspace: gtb's conf.d fragment, which
 * carries the tasks other toolchains contribute. It reads the tasks the
 * repository defines itself, which the fragment must not shadow. It has no
 * `gtb task` subcommands.
 */
export const miseToolchain: Toolchain = {
  plan: planMiseFragment,
  probes: [miseTasks],
  registrations: [],
};

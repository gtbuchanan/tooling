import type { Toolchain } from '#src/tasks/toolchain.js';
import { turboDependency } from '#src/toolchains/turbo/capabilities.js';
import { turboContextOf } from '#src/toolchains/turbo/context.js';
import { planTurbo } from '#src/toolchains/turbo/plan-config.js';
import { planScripts } from '#src/toolchains/turbo/plan-scripts.js';

/**
 * What the turbo toolchain keeps in the workspace: the root `turbo.json` and
 * the `package.json` scripts turbo runs each task through, both rendered from
 * the task graph and every toolchain's turbo settings. It has no `gtb task`
 * subcommands; `gtb turbo` is a root command.
 */
export const turboToolchain: Toolchain = {
  detects: [turboDependency],
  plan: (context) => {
    const turbo = turboContextOf(context);

    return [...planScripts(context, turbo), ...planTurbo(context, turbo)];
  },
  registrations: [],
};

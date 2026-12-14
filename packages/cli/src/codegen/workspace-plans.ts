import { type Plan, toolchainPlans } from '#src/tasks/toolchain.js';
import { toolchains } from '#src/toolchains/index.js';

/**
 * Every plan `gtb sync` applies and `gtb verify` reports: each registered
 * toolchain's, in registry order.
 */
export const workspacePlans: readonly Plan[] = toolchainPlans(toolchains);

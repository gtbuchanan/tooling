import type { Capability } from '#src/core/capability.js';
import type { Probe } from '#src/core/probe.js';
import type { Leaf } from '#src/tasks/leaf.js';
import {
  type Toolchain,
  toolchainCapabilities,
  toolchainLeaves,
  toolchainProbes,
} from '#src/tasks/toolchain.js';
import { batsToolchain } from '#src/toolchains/bats/index.js';
import { changesetsToolchain } from '#src/toolchains/changesets/index.js';
import { codecovToolchain } from '#src/toolchains/codecov/index.js';
import { eslintToolchain } from '#src/toolchains/eslint/index.js';
import { miseToolchain } from '#src/toolchains/mise/index.js';
import { npmToolchain } from '#src/toolchains/npm/index.js';
import { pklToolchain } from '#src/toolchains/pkl/index.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import { skillsToolchain } from '#src/toolchains/skills/index.js';
import { tsdownToolchain } from '#src/toolchains/tsdown/index.js';
import { turboToolchain } from '#src/toolchains/turbo/index.js';
import { typescriptToolchain } from '#src/toolchains/typescript/index.js';
import { vitestToolchain } from '#src/toolchains/vitest/index.js';

/**
 * Every toolchain contributing `gtb task` subcommands. Registering one here is
 * what gives its leaves a subcommand and a place in the generated config, so
 * neither can exist without the other.
 */
export const toolchains: readonly Toolchain[] = [
  batsToolchain,
  changesetsToolchain,
  codecovToolchain,
  eslintToolchain,
  miseToolchain,
  npmToolchain,
  pklToolchain,
  rustToolchain,
  skillsToolchain,
  tsdownToolchain,
  turboToolchain,
  typescriptToolchain,
  vitestToolchain,
];

/**
 * Every leaf task gtb generates a script and a turbo task for, in name order,
 * which is the order each aggregate lists its members in.
 */
export const leaves: readonly Leaf[] = toolchainLeaves(toolchains);

/**
 * Every capability the toolchains declare, which is what discovery detects.
 */
export const capabilities: readonly Capability[] = toolchainCapabilities(toolchains);

/**
 * Every probe the toolchains declare, which is what discovery collects for
 * the commands that plan the workspace.
 */
export const probes: readonly Probe<unknown>[] = toolchainProbes(toolchains);

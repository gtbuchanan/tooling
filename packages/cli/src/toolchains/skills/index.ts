import type { Toolchain } from '#src/tasks/toolchain.js';
import * as capabilities from '#src/toolchains/skills/capabilities.js';
import { compileSkills } from '#src/toolchains/skills/commands/compile-skills.js';
import { compileSkillsLeaf } from '#src/toolchains/skills/leaves.js';
import { planSkillApprovals } from '#src/toolchains/skills/plan.js';

/**
 * The skills toolchain's `gtb task` subcommands, what discovery detects for
 * it, and the skill approvals it keeps in `pnpm-workspace.yaml`.
 */
export const skillsToolchain: Toolchain = {
  detects: Object.values(capabilities),
  plan: planSkillApprovals,
  registrations: [
    { command: compileSkills, leaf: compileSkillsLeaf },
  ],
};

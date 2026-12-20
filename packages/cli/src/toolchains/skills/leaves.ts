import { outDirGlob, skillsOutDirEntry } from '#src/core/dist-source.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import type { Leaf } from '#src/tasks/leaf.js';
import { published } from '#src/toolchains/npm/capabilities.js';
import { skills } from '#src/toolchains/skills/capabilities.js';

/**
 * Compiles a package's authored skills into its build output.
 *
 * Runs in a package that both publishes and authors skills. Skills and
 * publishing on different packages leave the task with nothing to run.
 */
export const compileSkillsLeaf: Leaf = {
  aggregate: Aggregate.compile,
  appliesTo: pkg => pkg.capabilities.has(published) && pkg.capabilities.has(skills),
  name: 'compile:skills',
  task: () => ({
    inputs: ['skills/**'],
    outputs: [`${outDirGlob(skillsOutDirEntry)}/**`],
  }),
};

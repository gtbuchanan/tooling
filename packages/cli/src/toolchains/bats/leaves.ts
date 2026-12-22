import { Aggregate } from '#src/tasks/aggregates.js';
import type { Leaf, LeafTask } from '#src/tasks/leaf.js';
import { sourceNeeds } from '#src/tasks/needs.js';
import { batsTests } from '#src/toolchains/bats/capabilities.js';

/*
 * Turbo's strict env mode hides a variable no task declares. gtb puts its
 * libraries ahead of the caller's BATS_LIB_PATH rather than in place of it,
 * and reads BATS_NO_PARALLELIZE_ACROSS_FILES to run the suites one at a time.
 */
const batsTask = (): LeafTask => ({
  env: ['BATS_LIB_PATH', 'BATS_NO_PARALLELIZE_ACROSS_FILES'],
});

/**
 * bats over the package's suites under `test/`.
 * @remarks
 * The task declares no inputs, so turbo hashes the whole package: the scripts
 * a suite tests can sit anywhere in it, as a composite action's do.
 *
 * A monorepo root gets one too, because shell scripts often live where
 * another tool fixes them, outside every workspace package: chezmoi's
 * `home/`, a Debian package's tree. There turbo hashes the whole repository,
 * packages included, which reruns the suites more often than they need but
 * never misses a script they test.
 */
export const testBatsFastLeaf: Leaf = {
  aggregate: Aggregate.check,
  appliesTo: pkg => pkg.capabilities.has(batsTests),
  name: 'test:bats:fast',
  needs: () => sourceNeeds,
  root: {
    appliesTo: discovery => discovery.root.capabilities.has(batsTests),
    needs: () => sourceNeeds,
    task: batsTask,
  },
  task: batsTask,
};

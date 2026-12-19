import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { Aggregate } from '#src/tasks/aggregates.js';
import { createTaskGraph } from '#src/tasks/graph.js';
import type { Leaf, TaskGraph } from '#src/tasks/leaf.js';
import type { Need } from '#src/tasks/needs.js';
import { miseLeafTasks } from '#src/toolchains/mise/leaf-tasks.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const gtbCommand = (): string => `${faker.lorem.word()} ${faker.lorem.word()}`;

// A leaf applying to every package, needing what `needs` gives
const leafOf = (name: string, needs: readonly Need[] = []): Leaf => ({
  appliesTo: () => true,
  name,
  needs: () => needs,
  task: () => ({}),
});

const graphOf = (...leaves: readonly Leaf[]): TaskGraph =>
  createTaskGraph(leaves, makeDiscovery([makePackage()]));

const noneTaken: ReadonlySet<string> = new Set();

describe.concurrent(miseLeafTasks, () => {
  it('depends on generate for a codegen need where a script generates', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ generateScripts: ['generate:a'] })]);
    const leaf = leafOf('lint:a', [{ kind: 'codegen', scope: 'self' }]);

    const tasks = miseLeafTasks(createTaskGraph([leaf], discovery), noneTaken, gtbCommand());

    expect(tasks).toHaveProperty(['lint:a', 'depends'], [Aggregate.generate]);
  });

  // mise fails a run on a dependency it can't find
  it('depends on nothing for a codegen need where no script generates', ({ expect }) => {
    const leaf = leafOf('lint:a', [{ kind: 'codegen', scope: 'self' }]);

    const tasks = miseLeafTasks(graphOf(leaf), noneTaken, gtbCommand());

    expect(tasks).not.toHaveProperty(['lint:a', 'depends']);
  });

  it('runs each leaf through gtb task', ({ expect }) => {
    const gtb = gtbCommand();

    const tasks = miseLeafTasks(graphOf(leafOf('lint:a')), noneTaken, gtb);

    expect(tasks).toHaveProperty(['lint:a', 'run'], `${gtb} task lint:a`);
  });

  it('leaves out a leaf that applies to no package', ({ expect }) => {
    const leaf: Leaf = { ...leafOf('lint:a'), appliesTo: () => false };

    expect(miseLeafTasks(graphOf(leaf), noneTaken, gtbCommand())).toStrictEqual({});
  });

  it('leaves out a leaf whose name the repository takes', ({ expect }) => {
    const tasks = miseLeafTasks(graphOf(leafOf('lint:a')), new Set(['lint:a']), gtbCommand());

    expect(tasks).toStrictEqual({});
  });

  it('depends on the leaf a need names', ({ expect }) => {
    const graph = graphOf(
      leafOf('compile:a'),
      leafOf('pack:b', [{ kind: 'task', name: 'compile:a', scope: 'self' }]),
    );

    const tasks = miseLeafTasks(graph, noneTaken, gtbCommand());

    expect(tasks).toHaveProperty(['pack:b', 'depends'], ['compile:a']);
  });

  // A dependency on a task mise can't find fails the run
  it('depends on the leaf superseding the one a need names', ({ expect }) => {
    const superseded: Leaf = { ...leafOf('compile:a'), appliesTo: () => false };
    const superseding: Leaf = { ...leafOf('compile:b'), supersedes: ['compile:a'] };
    const graph = graphOf(
      superseded,
      superseding,
      leafOf('pack:c', [{ kind: 'task', name: 'compile:a', scope: 'self' }]),
    );

    const tasks = miseLeafTasks(graph, noneTaken, gtbCommand());

    expect(tasks).toHaveProperty(['pack:c', 'depends'], ['compile:b']);
  });

  it('depends on the members of the aggregate a need names', ({ expect }) => {
    const graph = graphOf(
      { ...leafOf('lint:a'), aggregate: Aggregate.lint },
      { ...leafOf('lint:b'), aggregate: Aggregate.lint },
      leafOf('deploy:c', [{ kind: 'task', name: Aggregate.lint, scope: 'self' }]),
    );

    const tasks = miseLeafTasks(graph, noneTaken, gtbCommand());

    expect(tasks).toHaveProperty(['deploy:c', 'depends'], ['lint:a', 'lint:b']);
  });

  // A single-package repository has no workspace dependencies, and #924 renders codegen
  it('gives a leaf needing only dependencies and codegen no depends', ({ expect }) => {
    const graph = graphOf(
      leafOf('compile:a'),
      leafOf('typecheck:b', [
        { kind: 'codegen', scope: 'self' },
        { kind: 'dependency-sources' },
        { kind: 'task', name: 'compile:a', scope: 'dependencies' },
      ]),
    );

    const tasks = miseLeafTasks(graph, noneTaken, gtbCommand());

    expect(tasks['typecheck:b']).not.toHaveProperty('depends');
  });
});

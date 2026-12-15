import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { createTaskGraph } from '#src/tasks/graph.js';
import { type Leaf, fromRoot } from '#src/tasks/leaf.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { pklSource } from '#src/toolchains/pkl/capabilities.js';
import { leafTasks } from '#src/toolchains/turbo/leaf-tasks.js';
import type { TurboTask } from '#src/toolchains/turbo/task.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const pklLeaf: Leaf = {
  aggregate: 'typecheck',
  appliesTo: pkg => pkg.capabilities.has(pklSource),
  name: 'check:pkl',
  task: () => ({ outputs: ['package'] }),
};

const eslintLeaf: Leaf = {
  aggregate: 'lint',
  appliesTo: pkg => pkg.capabilities.has(eslint),
  name: 'lint:eslint',
  root: {
    appliesTo: discovery => discovery.root.capabilities.has(eslint),
    task: () => ({ outputs: ['root'] }),
  },
  task: () => ({ outputs: ['package'] }),
};

const leaves = [pklLeaf, eslintLeaf];

const turboEdges: TurboTask = { dependsOn: [] };

export const leafWritingTurboEdges: Leaf = {
  ...pklLeaf,
  // @ts-expect-error -- a leaf states its edges as needs, never as dependsOn
  task: () => turboEdges,
};

describe.concurrent('leafTasks', () => {
  it('keys a package task by the leaf name', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage({ capabilities: new Set([eslint]) })],
      { isMonorepo: true },
    );

    const tasks = leafTasks(leaves, createTaskGraph(leaves, discovery));

    expect(tasks).toStrictEqual([['lint:eslint', { outputs: ['package'] }]]);
  });

  it('keys a root task by its root key', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([eslint]), isMonorepo: true },
    );

    const tasks = leafTasks(leaves, createTaskGraph(leaves, discovery));

    expect(tasks).toStrictEqual([['//#lint:eslint', { outputs: ['root'] }]]);
  });

  it('renders a package leaf\'s needs as its dependsOn', ({ expect }) => {
    const name = faker.lorem.word();
    const leaf: Leaf = {
      ...pklLeaf,
      needs: () => [{ kind: 'task', name, scope: 'dependencies' }],
    };
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([pklSource]) })]);

    const tasks = leafTasks([leaf], createTaskGraph([leaf], discovery));

    expect(tasks).toStrictEqual([['check:pkl', { dependsOn: [`^${name}`], outputs: ['package'] }]]);
  });

  it('renders a root leaf\'s needs at the root', ({ expect }) => {
    const leaf: Leaf = {
      ...eslintLeaf,
      root: {
        appliesTo: discovery => discovery.root.capabilities.has(eslint),
        needs: () => [{ kind: 'dependency-sources' }],
        task: () => ({ outputs: ['root'] }),
      },
    };
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([eslint]), isMonorepo: true },
    );

    const tasks = leafTasks([leaf], createTaskGraph([leaf], discovery));

    expect(tasks).toStrictEqual([
      ['//#lint:eslint', { dependsOn: ['^transit'], outputs: ['root'] }],
    ]);
  });

  it('writes an input relative to the root from turbo\'s root', ({ expect }) => {
    const file = `${faker.lorem.word()}.json`;
    const leaf: Leaf = { ...pklLeaf, task: () => ({ inputs: [fromRoot(file), 'src/**'] }) };
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([pklSource]) })]);

    const tasks = leafTasks([leaf], createTaskGraph([leaf], discovery));

    expect(tasks).toStrictEqual([['check:pkl', { inputs: [`$TURBO_ROOT$/${file}`, 'src/**'] }]]);
  });

  it('writes an output relative to the root from turbo\'s root', ({ expect }) => {
    const file = faker.lorem.word();
    const leaf: Leaf = { ...pklLeaf, task: () => ({ outputs: [fromRoot(file)] }) };
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([pklSource]) })]);

    const tasks = leafTasks([leaf], createTaskGraph([leaf], discovery));

    expect(tasks).toStrictEqual([['check:pkl', { outputs: [`$TURBO_ROOT$/${file}`] }]]);
  });

  it('declares an empty dependsOn for needs that render to nothing', ({ expect }) => {
    const leaf: Leaf = { ...pklLeaf, needs: () => [{ kind: 'codegen', scope: 'self' }] };
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([pklSource]) })]);

    const tasks = leafTasks([leaf], createTaskGraph([leaf], discovery));

    expect(tasks).toStrictEqual([['check:pkl', { dependsOn: [], outputs: ['package'] }]]);
  });
});

import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import { leaves, toolchains } from '#src/toolchains/index.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

describe.concurrent(createPlanContext, () => {
  it('builds the task graph over every registered leaf', ({ expect }) => {
    const discovery = makeDiscovery([makePackage()]);

    const context = createPlanContext(discovery, { force: false, ignored: new Set() });

    expect(context.graph.leaves).toStrictEqual(leaves);
  });

  it('hands plans every registered toolchain', ({ expect }) => {
    const discovery = makeDiscovery([makePackage()]);

    const context = createPlanContext(discovery);

    expect(context.toolchains).toStrictEqual(toolchains);
  });
});

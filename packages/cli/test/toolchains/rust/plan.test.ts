import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { WorkspaceDiscovery, WorkspacePackage } from '#src/core/discovery.js';
import type { PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { planTestScripts } from '#src/toolchains/rust/plan.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const contextOf = (discovery: WorkspaceDiscovery): PlanContext =>
  ({ discovery, force: false, ignored: new Set() });

// A package whose manifest holds a `test` script
const testingPackage = (): WorkspacePackage => {
  const dir = `/fake/${build.packageName()}`;

  return makePackage({ dir, manifest: { scripts: { test: build.packageName() } } });
};

describe.concurrent(planTestScripts, () => {
  it('flags a package\'s test script beside a root Cargo workspace', ({ expect }) => {
    const pkg = testingPackage();
    const discovery = makeDiscovery(
      [pkg, makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

    const messages = planTestScripts(contextOf(discovery))
      .map(finding => (finding.kind === 'problem' ? finding.message : finding.path));

    expect(messages).toStrictEqual([expect.stringMatching(`^${pkg.dir}: 'test' script`)]);
  });

  it('flags nothing without a root Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery([testingPackage(), makePackage()]);

    expect(planTestScripts(contextOf(discovery))).toStrictEqual([]);
  });
});

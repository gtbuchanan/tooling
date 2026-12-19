import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { createPlanContext } from '#src/codegen/plan-context.js';
import type {
  CliSource,
  WorkspaceDiscovery,
  WorkspacePackage,
} from '#src/core/discovery.js';
import type { PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { planTestScripts } from '#src/toolchains/rust/plan.js';
import { turboDependency } from '#src/toolchains/turbo/capabilities.js';
import { cliOnPath, makeDiscovery, makePackage } from '#test/helpers.js';

const contextOf = (discovery: WorkspaceDiscovery): PlanContext =>
  createPlanContext(discovery);

// A package whose manifest holds a `test` script
const testingPackage = (): WorkspacePackage => {
  const dir = `/fake/${build.packageName()}`;

  return makePackage({ dir, manifest: { scripts: { test: build.packageName() } } });
};

const gtbBuilt: CliSource = { kind: 'dependency', packageManager: 'pnpm' };

describe.concurrent(planTestScripts, () => {
  it('flags a package\'s test script beside a root Cargo workspace', ({ expect }) => {
    const pkg = testingPackage();
    const discovery = makeDiscovery(
      [pkg, makePackage()],
      { capabilities: new Set([cargoWorkspace, turboDependency]), cli: gtbBuilt },
    );
    const messages = planTestScripts(contextOf(discovery))
      .map(finding => (finding.kind === 'problem' ? finding.message : finding.path));

    expect(messages).toStrictEqual([expect.stringMatching(`^${pkg.dir}: 'test' script`)]);
  });

  it('flags nothing without a root Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery([testingPackage(), makePackage()], { cli: gtbBuilt });

    expect(planTestScripts(contextOf(discovery))).toStrictEqual([]);
  });

  it('flags nothing when test is ignored', ({ expect }) => {
    const discovery = makeDiscovery(
      [testingPackage(), makePackage()],
      { capabilities: new Set([cargoWorkspace, turboDependency]), cli: gtbBuilt },
    );

    expect(planTestScripts({ ...contextOf(discovery), ignored: new Set(['test']) }))
      .toStrictEqual([]);
  });

  // Without turbo, nothing runs `test` under `check` for the script to clash with
  it('flags nothing in a gtb build that does not depend on turbo', ({ expect }) => {
    const discovery = makeDiscovery(
      [testingPackage(), makePackage()],
      { capabilities: new Set([cargoWorkspace]), cli: gtbBuilt },
    );

    expect(planTestScripts(contextOf(discovery))).toStrictEqual([]);
  });

  // An hk-only adopter has no generated turbo.json for the script to clash in
  it('flags nothing in a repository gtb does not build', ({ expect }) => {
    const discovery = makeDiscovery(
      [testingPackage(), makePackage()],
      { capabilities: new Set([cargoWorkspace]), cli: cliOnPath },
    );

    expect(planTestScripts(contextOf(discovery))).toStrictEqual([]);
  });
});

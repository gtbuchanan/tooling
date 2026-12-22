import { describe, it } from 'vitest';
import { batsTests } from '#src/toolchains/bats/capabilities.js';
import { leaves } from '#src/toolchains/index.js';
import {
  generatePackageScripts,
  generateRequiredRootScripts,
  generateTurboJson,
} from '#src/toolchains/turbo/config.js';
import { cliOnPath, makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

const withSuites = () => makeDiscovery([makePackage({ capabilities: new Set([batsTests]) })]);

describe.concurrent(generateTurboJson, () => {
  it('runs test:bats:fast in check', ({ expect }) => {
    const result = generateTurboJson(turboContext(withSuites()));

    expect(result.tasks['check']?.dependsOn).toContain('test:bats:fast');
  });

  // The scripts a suite tests can sit anywhere in the package
  it('hashes the whole package for test:bats:fast', ({ expect }) => {
    const result = generateTurboJson(turboContext(withSuites()));

    expect(result.tasks['test:bats:fast']).not.toHaveProperty('inputs');
  });

  // turbo's strict env mode would otherwise hide the caller's from gtb
  it('passes BATS_LIB_PATH to test:bats:fast', ({ expect }) => {
    const result = generateTurboJson(turboContext(withSuites()));

    expect(result.tasks['test:bats:fast']?.env ?? []).toContain('BATS_LIB_PATH');
  });

  // The serial opt-out has to reach gtb, which reads it to schedule the suites
  it('passes BATS_NO_PARALLELIZE_ACROSS_FILES to test:bats:fast', ({ expect }) => {
    const result = generateTurboJson(turboContext(withSuites()));

    expect(result.tasks['test:bats:fast']?.env ?? []).toContain('BATS_NO_PARALLELIZE_ACROSS_FILES');
  });

  it('test:bats:fast depends on transit', ({ expect }) => {
    const result = generateTurboJson(turboContext(withSuites()));

    expect(result.tasks['test:bats:fast']?.dependsOn).toContain('transit');
  });

  it('omits test:bats:fast without a bats suite', ({ expect }) => {
    const discovery = makeDiscovery([makePackage()]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('test:bats:fast');
  });
});

/*
 * A monorepo whose root holds suites of its own, as one whose scripts another
 * tool fixes in place does: chezmoi's home/, a Debian package's tree.
 */
const monorepoWithRootSuites = () =>
  makeDiscovery([makePackage(), makePackage()], { capabilities: new Set([batsTests]) });

describe.concurrent('generateTurboJson — root bats', () => {
  it('runs //#test:bats:fast in the root\'s check', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootSuites()));

    expect(result.tasks['//#check']?.dependsOn).toContain('//#test:bats:fast');
  });

  // A suite can test a script a package's generate:* writes
  it('//#test:bats:fast depends on the packages\' sources', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootSuites()));

    expect(result.tasks['//#test:bats:fast']?.dependsOn).toContain('^transit');
  });

  it('omits //#test:bats:fast where the monorepo root holds no suite', ({ expect }) => {
    const discovery = makeDiscovery([makePackage(), makePackage()]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('//#test:bats:fast');
  });

  // There the root is the package, which the package task already covers
  it('omits //#test:bats:fast in a single-package repository', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage({ capabilities: new Set([batsTests]) })],
      { capabilities: new Set([batsTests]) },
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('//#test:bats:fast');
  });

  it('passes BATS_LIB_PATH to //#test:bats:fast', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootSuites()));

    expect(result.tasks['//#test:bats:fast']?.env ?? []).toContain('BATS_LIB_PATH');
  });

  it('generates the root\'s test:bats:fast script', ({ expect }) => {
    const context = turboContext(monorepoWithRootSuites());

    expect(generateRequiredRootScripts(context))
      .toHaveProperty('test:bats:fast', 'gtb task test:bats:fast');
  });
});

describe.concurrent(generatePackageScripts, () => {
  it('generates test:bats:fast for a package with bats suites', ({ expect }) => {
    const pkg = makePackage({ capabilities: new Set([batsTests]) });

    expect(generatePackageScripts(leaves, pkg, cliOnPath))
      .toHaveProperty('test:bats:fast', 'gtb task test:bats:fast');
  });
});

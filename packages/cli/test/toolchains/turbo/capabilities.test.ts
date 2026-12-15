import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { discoverPackage } from '#src/core/discovery.js';
import { capabilities } from '#src/toolchains/index.js';
import { turboDependency } from '#src/toolchains/turbo/capabilities.js';
import { createTempDir, writeJson } from '#test/helpers.js';

const discoverWith = (manifest: Record<string, unknown>) => {
  const dir = createTempDir();
  writeJson(dir, 'package.json', manifest);

  return discoverPackage(dir, capabilities);
};

describe.concurrent('turboDependency', () => {
  const installedFields = ['dependencies', 'devDependencies', 'optionalDependencies'];

  it.for(installedFields)('holds where turbo is in %s', (field, { expect }) => {
    const pkg = discoverWith({ [field]: { turbo: build.semverRange() } });

    expect(pkg.capabilities.has(turboDependency)).toBe(true);
  });

  it('does not hold without a turbo dependency', ({ expect }) => {
    const pkg = discoverWith({ devDependencies: build.dependencyMap() });

    expect(pkg.capabilities.has(turboDependency)).toBe(false);
  });
});

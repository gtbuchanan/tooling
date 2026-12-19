import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { discoverPackage } from '#src/core/discovery.js';
import { batsTests } from '#src/toolchains/bats/capabilities.js';
import { createTempDir, writeJson } from '#test/helpers.js';

/**
 * Discovers a package holding `files`, each a path relative to the package.
 */
const discover = (files: readonly string[]) => {
  const dir = createTempDir();
  writeJson(dir, 'package.json', {});
  for (const file of files) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), '');
  }

  return discoverPackage(dir, [batsTests]);
};

describe.concurrent('batsTests', () => {
  it('holds for a bats suite directly under test/', ({ expect }) => {
    expect(discover(['test/cli.bats']).capabilities.has(batsTests)).toBe(true);
  });

  it('holds for a bats suite nested under test/', ({ expect }) => {
    const result = discover(['test/actions/version-check/version-check.bats']);

    expect(result.capabilities.has(batsTests)).toBe(true);
  });

  it('does not hold for a test/ directory without a bats suite', ({ expect }) => {
    expect(discover(['test/cli.test.ts']).capabilities.has(batsTests)).toBe(false);
  });

  it('does not hold for a directory named like a suite', ({ expect }) => {
    expect(discover(['test/fixtures.bats/cli.sh']).capabilities.has(batsTests)).toBe(false);
  });

  // The leaf runs the suites under test/, so one anywhere else isn't its to run
  it('does not hold for a bats suite outside test/', ({ expect }) => {
    expect(discover(['scripts/cli.bats']).capabilities.has(batsTests)).toBe(false);
  });
});

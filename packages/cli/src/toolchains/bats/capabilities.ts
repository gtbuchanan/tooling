import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Capability, CapabilitySource } from '#src/core/capability.js';

const testDir = 'test';

/*
 * Discovery lists a package's top level alone, and a suite usually sits
 * beside what it tests, several directories down.
 */
const hasSuite = (dir: string): boolean => {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .some(entry => entry.isFile() && entry.name.endsWith('.bats'));
  } catch {
    return false;
  }
};

/**
 * Holds bats suites: a `test/` directory with a `*.bats` file at any depth.
 */
export const batsTests: Capability = {
  detect: ({ dir, directories }: CapabilitySource) =>
    directories.includes(testDir) && hasSuite(path.join(dir, testDir)),
  name: 'batsTests',
};

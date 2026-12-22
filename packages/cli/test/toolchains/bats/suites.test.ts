import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { findSuites } from '#src/toolchains/bats/suites.js';
import { createTempDir } from '#test/helpers.js';

const touch = (dir: string, file: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), '');
};

describe.concurrent(findSuites, () => {
  it('lists suites at any depth, sorted', ({ expect }) => {
    const dir = createTempDir();
    touch(dir, 'zeta.bats');
    touch(dir, 'actions/version-check/version-check.bats');
    touch(dir, 'alpha.bats');

    expect(findSuites(dir)).toStrictEqual([
      'actions/version-check/version-check.bats',
      'alpha.bats',
      'zeta.bats',
    ]);
  });

  // Helpers and fixtures sit beside the suites they serve
  it('leaves out files that are not suites', ({ expect }) => {
    const dir = createTempDir();
    touch(dir, 'suite.bats');
    touch(dir, 'helpers.bash');
    touch(dir, 'fixtures/data.json');

    expect(findSuites(dir)).toStrictEqual(['suite.bats']);
  });
});

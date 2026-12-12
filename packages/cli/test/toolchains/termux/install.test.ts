import { faker } from '@faker-js/faker';
import type { Agent } from 'package-manager-detector';
import { describe, it } from 'vitest';
import { planInstall } from '#src/toolchains/termux/install.js';

interface InstallCase {
  readonly agent: Agent;
  readonly install: readonly string[];
}

const installCases: readonly InstallCase[] = [
  { agent: 'pnpm', install: ['pnpm', 'i', '--frozen-lockfile'] },
  { agent: 'npm', install: ['npm', 'ci'] },
];

describe.concurrent(planInstall, () => {
  it.for(installCases)('installs $agent dependencies from the lockfile', (
    { agent, install },
    { expect },
  ) => {
    const declared = { agent, name: agent, version: faker.system.semver() };

    expect(planInstall(declared)).toStrictEqual(install);
  });

  /*
   * Without a lockfile or a declared package manager there is nothing to
   * install frozen.
   */
  it('rejects a repository that declares no package manager', ({ expect }) => {
    expect(() => planInstall(undefined)).toThrow('lockfile');
  });
});

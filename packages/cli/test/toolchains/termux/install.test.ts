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

    expect(planInstall({ kind: 'dependencies' }, declared)).toStrictEqual(install);
  });

  /*
   * Without a lockfile or a declared package manager there is nothing to
   * install frozen.
   */
  it('rejects a repository that declares no package manager', ({ expect }) => {
    expect(() => planInstall({ kind: 'dependencies' }, undefined)).toThrow('lockfile');
  });

  // The repository's mise pin and lockfile decide the version
  it('installs gtb from the repository\'s mise pin', ({ expect }) => {
    expect(planInstall({ kind: 'gtb' }, undefined))
      .toStrictEqual(['mise', 'install', 'npm:@gtbuchanan/cli']);
  });

  it('installs nothing unless asked', ({ expect }) => {
    expect(planInstall({ kind: 'none' }, undefined)).toStrictEqual([]);
  });
});

import { describe, it } from 'vitest';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { rustToolchain } from '#src/toolchains/rust/index.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const turboSettings = (discovery: Parameters<NonNullable<typeof rustToolchain.turbo>>[0]) =>
  rustToolchain.turbo?.(discovery);

describe.concurrent('rustToolchain turbo settings', () => {
  it('turns on Cargo workspaces where the root is a Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

    expect(turboSettings(discovery)).toHaveProperty(
      'futureFlags',
      ['experimentalCargoWorkspaces'],
    );
  });

  /*
   * turbo disables caching for Cargo tasks wherever Cargo config exists
   * outside the repository, even config that changes no output.
   */
  it('runs under the aggregates Cargo commands back', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

    expect(turboSettings(discovery)).toHaveProperty('runsUnder', ['check', 'lint']);
  });

  it('runs turbo\'s built-in Cargo test from check', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage()],
      { capabilities: new Set([cargoWorkspace]) },
    );

    expect(turboSettings(discovery)).toHaveProperty(
      'tasks',
      [{ aggregate: 'check', name: 'test' }],
    );
  });

  it('asks for nothing where only a package is a Cargo workspace', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([cargoWorkspace]) })]);

    expect(turboSettings(discovery)).toStrictEqual({});
  });
});

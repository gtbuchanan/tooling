import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { executePublishCrates } from '#src/release/crate-release.js';
import { createCargoRoot, publishCalls, stubCrateDeps } from '#test/release/crate-fixtures.js';

/*
 * cargo publishes only an archive it builds itself, so the publish checks
 * that cargo builds the one `pack` verified before letting it reach
 * crates.io.
 */
describe.concurrent('executePublishCrates against pack\'s archives', () => {
  it('packages the pending crates the way cargo publish will', async ({ expect }) => {
    const [released, pending] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [released]: ['0.1.0'] },
      members: [{ name: pending }, { name: released }],
    });

    await executePublishCrates(stub.deps);

    expect(stub.cargoCalls().map(call => call.args)).toContainEqual([
      'package',
      '--locked',
      '--no-verify',
      '--registry',
      'crates-io',
      `--package=${pending}`,
    ]);
  });

  it('refuses a crate whose archive differs from the one pack verified', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), { archiveDrift: [name], members: [{ name }] });

    await expect(executePublishCrates(stub.deps))
      .rejects.toThrow(`${name}@0.1.0's archive differs from the one pack verified`);
  });

  it('publishes nothing where an archive differs', async ({ expect }) => {
    const [name, sibling] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      archiveDrift: [name],
      members: [{ name }, { name: sibling }],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(Error);

    expect(publishCalls(stub)).toStrictEqual([]);
  });

  it('refuses a crate pack left no archive for', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), { members: [{ name }], unpacked: [name] });

    await expect(executePublishCrates(stub.deps))
      .rejects.toThrow(`pack left no archive for ${name}@0.1.0`);
  });

  // Nothing reaches crates.io, so there is nothing to authenticate for
  it('mints no crates.io token where an archive differs', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      archiveDrift: [name],
      members: [{ name }],
      oidc: true,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(Error);

    expect(stub.fetched().filter(url => !url.startsWith('https://index.crates.io/')))
      .toStrictEqual([]);
  });

  it('still releases the crates crates.io holds where an archive differs', async ({ expect }) => {
    const [released, drifted] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      archiveDrift: [drifted],
      indexed: { [released]: ['0.1.0'] },
      members: [{ name: drifted }, { name: released }],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(Error);

    expect(stub.createCalls().flatMap(call => call.args)).toContain(`${released}@0.1.0`);
  });

  it('fails with cargo\'s reason where cargo package fails', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: build.packageName() }],
      packageExit: 101,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/package failed/v);
  });
});

import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { executePublishCrates } from '#src/release/crate-release.js';
import { createCargoRoot, stubCrateDeps } from '#test/release/crate-fixtures.js';

const tokensEndpoint = 'https://crates.io/api/v1/trusted_publishing/tokens';

describe.concurrent(executePublishCrates, () => {
  it('publishes with the token crates.io\'s trusted publishing exchanged', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: build.packageName() }],
      oidc: true,
    });

    await executePublishCrates(stub.deps);

    expect(stub.publishEnvs()[0]).toHaveProperty('CARGO_REGISTRY_TOKEN', stub.token);
  });

  it('releases the crates crates.io has when the token exchange is refused', async ({ expect }) => {
    const [released, fresh] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      exchangeStatus: 400,
      indexed: { [released]: ['0.1.0'] },
      members: [{ name: released }, { name: fresh }],
      oidc: true,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/token exchange failed/v);
    expect(stub.createCalls().map(call => call.args[2])).toStrictEqual([`${released}@0.1.0`]);
  });

  it('exchanges no token when crates.io has every version', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: ['0.1.0'] },
      members: [{ name }],
      oidc: true,
    });

    await executePublishCrates(stub.deps);

    expect(stub.fetched()).not.toContain(tokensEndpoint);
  });
});

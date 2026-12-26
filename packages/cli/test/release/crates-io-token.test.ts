import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { type CratesIoTokenDeps, withCratesIoToken } from '#src/release/crates-io-token.js';
import { captureLogger } from '#test/helpers.js';

interface FetchCall {
  readonly init: RequestInit | undefined;
  readonly url: string;
}

interface TokenStubOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly exchangeStatus?: number;
  // The revoke's request fails before any response, as on a dropped connection
  readonly isRevokeUnreachable?: boolean;
  readonly revokeStatus?: number;
}

const tokensEndpoint = 'https://crates.io/api/v1/trusted_publishing/tokens';

const secret = (): string => faker.string.alphanumeric(32);

/*
 * GitHub's OIDC variables and a fetch answering GitHub's ID-token request and
 * crates.io's token exchange and revoke, recording every call.
 */
const stubTokenDeps = (options: TokenStubOptions = {}) => {
  const requestUrl = `${faker.internet.url()}/token?api-version=2.0`;
  const requestToken = secret();
  const jwt = secret();
  const token = secret();
  const calls: FetchCall[] = [];
  const { err, logger, out } = captureLogger();
  const answer = (url: string, init: RequestInit | undefined): Response => {
    if (url.startsWith(requestUrl)) {
      return Response.json({ value: jwt });
    }
    if (init?.method === 'DELETE') {
      return new Response(undefined, { status: options.revokeStatus ?? 204 });
    }
    const status = options.exchangeStatus ?? 200;

    return status === 200
      ? Response.json({ token })
      : Response.json({ errors: [{ detail: 'no trusted publisher' }] }, { status });
  };
  const deps: CratesIoTokenDeps = {
    env: options.env ?? {
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: requestToken,
      ACTIONS_ID_TOKEN_REQUEST_URL: requestUrl,
    },
    fetch: (url, init) => {
      calls.push({ init, url });

      return options.isRevokeUnreachable === true && init?.method === 'DELETE'
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(answer(url, init));
    },
    logger,
  };

  return { calls, deps, err, jwt, out, requestToken, requestUrl, token };
};

const authorization = (call: FetchCall | undefined): string | undefined =>
  new Headers(call?.init?.headers).get('authorization') ?? undefined;

const callTo = (calls: readonly FetchCall[], method: string): FetchCall | undefined =>
  calls.find(call => call.url === tokensEndpoint && call.init?.method === method);

const recordEnv = () => {
  const envs: (NodeJS.ProcessEnv | undefined)[] = [];
  const publish = (env?: NodeJS.ProcessEnv): Promise<string> => {
    envs.push(env);

    return Promise.resolve('published');
  };

  return { envs, publish };
};

const failingPublish = (): Promise<never> => Promise.reject(new Error('cargo publish failed'));

describe.concurrent(withCratesIoToken, () => {
  it('leaves a CARGO_REGISTRY_TOKEN set in the environment to cargo', async ({ expect }) => {
    const stub = stubTokenDeps({ env: { CARGO_REGISTRY_TOKEN: secret() } });
    const { envs, publish } = recordEnv();

    await withCratesIoToken(stub.deps, publish);

    expect({ calls: stub.calls, envs }).toStrictEqual({ calls: [], envs: [undefined] });
  });

  it('leaves cargo to its own credentials outside GitHub Actions', async ({ expect }) => {
    const stub = stubTokenDeps({ env: {} });
    const { envs, publish } = recordEnv();

    await withCratesIoToken(stub.deps, publish);

    expect({ calls: stub.calls, envs }).toStrictEqual({ calls: [], envs: [undefined] });
  });

  it('exchanges a token when CARGO_REGISTRY_TOKEN is set but empty', async ({ expect }) => {
    const stub = stubTokenDeps();
    const deps = { ...stub.deps, env: { ...stub.deps.env, CARGO_REGISTRY_TOKEN: '' } };
    const { envs, publish } = recordEnv();

    await withCratesIoToken(deps, publish);

    expect(envs[0]).toHaveProperty('CARGO_REGISTRY_TOKEN', stub.token);
  });

  it('requests a GitHub ID token for the crates.io audience', async ({ expect }) => {
    const stub = stubTokenDeps();

    await withCratesIoToken(stub.deps, recordEnv().publish);

    const [request] = stub.calls;

    expect({
      authorization: authorization(request),
      audience: new URL(request?.url ?? '').searchParams.get('audience'),
    }).toStrictEqual({ audience: 'crates.io', authorization: `Bearer ${stub.requestToken}` });
  });

  it('exchanges the ID token at crates.io', async ({ expect }) => {
    const stub = stubTokenDeps();

    await withCratesIoToken(stub.deps, recordEnv().publish);

    expect(callTo(stub.calls, 'POST')?.init?.body).toBe(JSON.stringify({ jwt: stub.jwt }));
  });

  it('gives cargo the exchanged token', async ({ expect }) => {
    const stub = stubTokenDeps();
    const { envs, publish } = recordEnv();

    await withCratesIoToken(stub.deps, publish);

    expect(envs[0]).toHaveProperty('CARGO_REGISTRY_TOKEN', stub.token);
  });

  it('keeps the rest of the environment for cargo', async ({ expect }) => {
    const stub = stubTokenDeps();
    const { envs, publish } = recordEnv();

    await withCratesIoToken(stub.deps, publish);

    expect(envs[0]).toHaveProperty('ACTIONS_ID_TOKEN_REQUEST_URL', stub.requestUrl);
  });

  it('masks the exchanged token in the GitHub Actions log', async ({ expect }) => {
    const stub = stubTokenDeps();

    await withCratesIoToken(stub.deps, recordEnv().publish);

    expect(stub.out()).toContain(`::add-mask::${stub.token}`);
  });

  it('returns what publish returns', async ({ expect }) => {
    const stub = stubTokenDeps();

    await expect(withCratesIoToken(stub.deps, recordEnv().publish)).resolves.toBe('published');
  });

  it('revokes the exchanged token after publishing', async ({ expect }) => {
    const stub = stubTokenDeps();

    await withCratesIoToken(stub.deps, recordEnv().publish);

    expect(authorization(callTo(stub.calls, 'DELETE'))).toBe(`Bearer ${stub.token}`);
  });

  it('revokes the exchanged token when publishing fails', async ({ expect }) => {
    const stub = stubTokenDeps();
    const publishing = withCratesIoToken(stub.deps, failingPublish);

    await expect(publishing).rejects.toThrow('cargo publish failed');

    expect(authorization(callTo(stub.calls, 'DELETE'))).toBe(`Bearer ${stub.token}`);
  });

  it('reports a failed revoke without failing the publish', async ({ expect }) => {
    const stub = stubTokenDeps({ revokeStatus: 500 });

    await expect(withCratesIoToken(stub.deps, recordEnv().publish)).resolves.toBe('published');
    expect(stub.err()).toContain('revoking the crates.io token failed: 500');
  });

  it('reports an unreachable revoke without failing the publish', async ({ expect }) => {
    const stub = stubTokenDeps({ isRevokeUnreachable: true });

    await expect(withCratesIoToken(stub.deps, recordEnv().publish)).resolves.toBe('published');
    expect(stub.err()).toContain('revoking the crates.io token failed: fetch failed');
  });

  it('keeps publishing\'s error when the revoke is unreachable too', async ({ expect }) => {
    const stub = stubTokenDeps({ isRevokeUnreachable: true });
    const publishing = withCratesIoToken(stub.deps, failingPublish);

    await expect(publishing).rejects.toThrow('cargo publish failed');
  });

  it('fails with crates.io\'s reason when the exchange is refused', async ({ expect }) => {
    const stub = stubTokenDeps({ exchangeStatus: 400 });

    await expect(withCratesIoToken(stub.deps, recordEnv().publish))
      .rejects.toThrow(/crates\.io token exchange failed: 400 .*no trusted publisher/v);
  });

  it('does not publish when the exchange is refused', async ({ expect }) => {
    const stub = stubTokenDeps({ exchangeStatus: 400 });
    const { envs, publish } = recordEnv();
    const exchange = withCratesIoToken(stub.deps, publish);

    await expect(exchange).rejects.toThrow(/exchange/v);

    expect(envs).toStrictEqual([]);
  });
});

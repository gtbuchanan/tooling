import * as v from 'valibot';
import type { Logger } from '#src/core/logger.js';

/**
 * Injected side effects for {@link withCratesIoToken}.
 */
export interface CratesIoTokenDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  readonly logger: Logger;
}

/**
 * GitHub's OIDC request endpoint and the bearer that authorizes a request to
 * it, both set on a job granted `id-token: write`.
 */
interface OidcRequest {
  readonly token: string;
  readonly url: string;
}

// crates.io names its trusted-publishing audience by its host
const audience = 'crates.io';

const tokensEndpoint = 'https://crates.io/api/v1/trusted_publishing/tokens';

const userAgent = { 'User-Agent': '@gtbuchanan/cli' };

const IdTokenSchema = v.object({ value: v.string() });

const ExchangeSchema = v.object({ token: v.string() });

const oidcRequestOf = (env: NodeJS.ProcessEnv): OidcRequest | undefined => {
  const {
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: token,
    ACTIONS_ID_TOKEN_REQUEST_URL: url,
  } = env;

  return token === undefined || token === '' || url === undefined || url === ''
    ? undefined
    : { token, url };
};

const requireOk = async (response: Response, operation: string): Promise<Response> => {
  if (!response.ok) {
    throw new Error(`${operation} failed: ${String(response.status)} ${await response.text()}`);
  }

  return response;
};

const requestIdToken = async (deps: CratesIoTokenDeps, oidc: OidcRequest): Promise<string> => {
  const url = new URL(oidc.url);
  url.searchParams.set('audience', audience);
  const response = await deps.fetch(url.href, {
    headers: { Authorization: `Bearer ${oidc.token}` },
  });
  const accepted = await requireOk(response, 'GitHub ID token request');
  const body: unknown = await accepted.json();

  return v.parse(IdTokenSchema, body).value;
};

const exchangeToken = async (deps: CratesIoTokenDeps, jwt: string): Promise<string> => {
  const response = await deps.fetch(tokensEndpoint, {
    body: JSON.stringify({ jwt }),
    headers: { 'Content-Type': 'application/json', ...userAgent },
    method: 'POST',
  });
  const accepted = await requireOk(response, 'crates.io token exchange');
  const body: unknown = await accepted.json();

  return v.parse(ExchangeSchema, body).token;
};

// Why the revoke failed, a status crates.io answered or a request that never reached it
const revokeFailure = async (
  deps: CratesIoTokenDeps,
  token: string,
): Promise<string | undefined> => {
  try {
    const response = await deps.fetch(tokensEndpoint, {
      headers: { Authorization: `Bearer ${token}`, ...userAgent },
      method: 'DELETE',
    });

    return response.ok ? undefined : String(response.status);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/*
 * A failed revoke is reported rather than thrown: the crates are published by
 * then, a trusted-publishing token expires on its own, and a throw from the
 * revoke would replace a failed publish's own error.
 */
const revokeToken = async (deps: CratesIoTokenDeps, token: string): Promise<void> => {
  const failure = await revokeFailure(deps, token);
  if (failure !== undefined) {
    deps.logger.error(`revoking the crates.io token failed: ${failure}`);
  }
};

/**
 * Runs `publish` with crates.io credentials, passing it the environment cargo
 * should run with, or `undefined` for the process's own.
 * @remarks
 * A `CARGO_REGISTRY_TOKEN` already set wins, which is how a Forgejo runner
 * authenticates, since crates.io trusts no OIDC issuer but GitHub's. On a
 * GitHub job granted `id-token: write`, the token comes from crates.io's
 * trusted publishing instead and is revoked once `publish` settles. Anywhere
 * else cargo falls back to its own credentials, as `cargo login` stored them.
 * @see https://crates.io/docs/trusted-publishing
 */
export const withCratesIoToken = async <T>(
  deps: CratesIoTokenDeps,
  publish: (env?: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> => {
  const oidc = oidcRequestOf(deps.env);
  const preset = deps.env['CARGO_REGISTRY_TOKEN'];
  if (oidc === undefined || (preset !== undefined && preset !== '')) {
    return publish();
  }

  const token = await exchangeToken(deps, await requestIdToken(deps, oidc));
  deps.logger.info(`::add-mask::${token}`);
  try {
    return await publish({ ...deps.env, CARGO_REGISTRY_TOKEN: token });
  } finally {
    await revokeToken(deps, token);
  }
};

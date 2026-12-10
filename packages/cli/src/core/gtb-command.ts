import type { CliSource } from '#src/core/discovery.js';

/*
 * Outside pnpm, `node_modules/.bin` is not on PATH, so a bare `gtb` won't
 * resolve the way it does in package.json scripts:
 *   - workspace: the `pnpm run gtb` script shim (source, no build needed)
 *   - dependency: `pnpm exec` finds it in node_modules
 *   - path (hk-only adopter): bare `gtb` from mise's npm: backend, so no
 *     node_modules/pnpm project is needed — add `npm:@gtbuchanan/cli` to [tools]
 */
const commands: Readonly<Record<CliSource['kind'], readonly [string, ...string[]]>> = {
  dependency: ['pnpm', 'exec', 'gtb'],
  path: ['gtb'],
  workspace: ['pnpm', 'run', 'gtb'],
};

/**
 * The argument array that runs gtb from outside pnpm, where a mise task or a
 * command turbo spawns itself runs, for the repository's CLI source.
 */
export const gtbCommand = (cli: CliSource): readonly [string, ...string[]] => commands[cli.kind];

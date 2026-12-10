import { resolveCommand } from 'package-manager-detector';
import type { CliSource } from '#src/core/discovery.js';

const bareGtb: readonly [string, ...string[]] = ['gtb'];

/**
 * The argument array that runs gtb from outside a package manager script,
 * where a mise task or a command turbo spawns itself runs, so
 * `node_modules/.bin` isn't on PATH and a bare `gtb` won't resolve the way it
 * does in package.json scripts.
 *
 * - workspace: the repository vendoring the CLI runs its `gtb` script
 *   through the package manager, which runs the source with no build.
 * - dependency: the package manager runs the copy it installed, as
 *   `npx gtb`, `pnpm exec gtb` or the like.
 * - path: an hk-only adopter runs `gtb` from PATH, as mise's `npm:` backend
 *   puts it, so no node_modules or package manager is needed.
 *
 * Where discovery found no package manager, or one package-manager-detector
 * has no command for, `gtb` has to come from PATH too.
 */
export const gtbCommand = (cli: CliSource): readonly [string, ...string[]] => {
  if (cli.kind === 'path' || cli.packageManager === undefined) {
    return bareGtb;
  }

  const resolved = resolveCommand(
    cli.packageManager,
    cli.kind === 'workspace' ? 'run' : 'execute-local',
    ['gtb'],
  );

  return resolved === null ? bareGtb : [resolved.command, ...resolved.args];
};

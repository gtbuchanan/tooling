import { resolveCommand } from 'package-manager-detector';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';

/**
 * The frozen install of the repository's dependencies, as the package manager
 * it declares runs one: `pnpm i --frozen-lockfile`, `npm ci` and the like,
 * from package-manager-detector, which discovery also runs gtb through.
 * Frozen because the snapshot holds the lockfile the repository committed,
 * and an install that rewrites it would test something else.
 */
export const planInstall = (
  declared: DeclaredPackageManager | undefined,
): readonly string[] => {
  const resolved = declared === undefined
    ? undefined
    : resolveCommand(declared.agent, 'frozen', []) ?? undefined;
  if (resolved === undefined) {
    throw new Error(
      'gtb termux exec --install needs a lockfile or a package manager declared in package.json',
    );
  }

  return [resolved.command, ...resolved.args];
};

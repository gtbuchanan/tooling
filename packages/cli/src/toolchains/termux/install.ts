import { resolveCommand } from 'package-manager-detector';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';

/**
 * What a run installs before its command.
 *
 * - `none`: nothing.
 * - `dependencies`: the repository's dependencies, frozen, with the package
 *   manager it declares.
 * - `gtb`: the repository's mise pin of gtb, where it has no Node project.
 */
export type InstallPlan =
  | { readonly kind: 'dependencies' }
  | { readonly kind: 'gtb' }
  | { readonly kind: 'none' };

/*
 * The frozen install as the declared package manager runs one: `pnpm i
 * --frozen-lockfile`, `npm ci` and the like, from package-manager-detector,
 * which discovery also runs gtb through. Frozen because the snapshot holds the
 * lockfile the repository committed, and an install that rewrites it would
 * test something else.
 */
const frozenInstall = (declared: DeclaredPackageManager | undefined): readonly string[] => {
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

/**
 * The command that carries out `plan`, for a repository that declares
 * `declared`. gtb's install goes through mise, whose pin and lockfile in the
 * repository decide its version.
 */
export const planInstall = (
  plan: InstallPlan,
  declared: DeclaredPackageManager | undefined,
): readonly string[] => {
  switch (plan.kind) {
    case 'dependencies': {
      return frozenInstall(declared);
    }
    case 'gtb': {
      return ['mise', 'install', 'npm:@gtbuchanan/cli'];
    }
    case 'none': {
      return [];
    }
  }
};

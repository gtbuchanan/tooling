import type { WorkspaceDiscovery, WorkspaceRoot } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';

/**
 * What of discovery the hk mise config is generated from.
 */
export type HkMiseInput = Pick<WorkspaceDiscovery, 'cli'> & {
  readonly root: Pick<WorkspaceRoot, 'hkFiles'>;
};

/**
 * One key of a mise config table, with the comment lines the generated file
 * explains it with.
 */
export interface MiseEntry {
  readonly comment: readonly string[];
  readonly key: string;
  readonly value: boolean | string | readonly string[];
}

/**
 * One mise task, as the generated fragment writes it.
 */
export interface MiseTask {
  /**
   * The tasks, or task globs, mise runs first.
   */
  readonly depends?: readonly string[];
  /**
   * The tasks, or task globs, mise runs once the task's own `run` is done.
   */
  readonly depends_post?: readonly string[];
  readonly description: string;
  /**
   * The files the task writes, which mise reruns it to restore when missing.
   */
  readonly outputs?: readonly string[];
  /**
   * The command, where the task runs one of its own.
   */
  readonly run?: string;
  /**
   * The files the task reads, which mise skips it while unchanged.
   */
  readonly sources?: readonly string[];
}

/**
 * What the hk toolchain adds to gtb's mise fragment.
 */
export interface HkMiseConfig {
  readonly env: readonly MiseEntry[];
  readonly hooks: readonly MiseEntry[];
  readonly tasks: Readonly<Record<string, MiseTask>>;
}

/**
 * What hk needs from mise, or `undefined` in a repo with no hk config, where
 * none of it would do anything.
 *
 * The install runs as a project `postinstall` hook rather than hk's own
 * tool-level one: `hk install` writes each clone's git config, and a
 * tool-level hook runs only when mise installs hk, once per machine.
 */
export const hkMiseConfig = (
  { cli, root: { hkFiles } }: HkMiseInput,
): HkMiseConfig | undefined => {
  if (hkFiles.length === 0) {
    return undefined;
  }

  // mise tasks run outside pnpm
  const gtb = gtbCommand(cli).join(' ');
  return {
    env: [{
      comment: [
        'Has hk wrap each hook step in `mise x`, so the tools [tools] pins resolve',
        'without shell activation.',
      ],
      key: 'HK_MISE',
      value: '1',
    }],
    hooks: [{
      comment: [
        'Runs on every `mise install`, one with nothing to install included, so',
        'each new clone or worktree gets the git hooks.',
      ],
      key: 'postinstall',
      value: 'hk install --mise',
    }],
    tasks: {
      'hk:all': {
        description: 'Run hk across all files (fixes locally, checks in CI)',
        run: `${gtb} hk all`,
      },
      'hk:base': {
        description: 'Run hk on files changed from a base ref (fixes locally, checks in CI)',
        run: `${gtb} hk base`,
      },
    },
  };
};

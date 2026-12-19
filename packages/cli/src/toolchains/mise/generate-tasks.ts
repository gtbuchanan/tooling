import { resolveCommand } from 'package-manager-detector';
import type { CliSource, WorkspaceDiscovery } from '#src/core/discovery.js';
import { Aggregate } from '#src/tasks/aggregates.js';
import { workspaceGenerateScripts } from '#src/tasks/generate-scripts.js';
import type { MiseTask } from '#src/toolchains/hk/mise-config.js';

/*
 * npm ships with Node and runs any package.json script, so it stands in where
 * discovery found no package manager.
 */
const scriptCommand = ({ packageManager = 'npm' }: CliSource, script: string): string => {
  const resolved = resolveCommand(packageManager, 'run', [script]);

  return resolved === null
    ? `npm run ${script}`
    : [resolved.command, ...resolved.args].join(' ');
};

/**
 * The repository's `generate:*` scripts as mise tasks, for a single-package
 * repository that mise runs gtb's leaves in, with `generate` running them all
 * for the leaves reading generated sources to depend on. Each runs every time,
 * as turbo's uncached codegen does in a single-package repository. A name the
 * repository takes is left to its own task, so `generate` runs that task in
 * the script's place.
 */
export const miseGenerateTasks = (
  discovery: WorkspaceDiscovery,
  taken: ReadonlySet<string>,
): Readonly<Record<string, MiseTask>> => {
  const scripts = workspaceGenerateScripts(discovery);
  if (scripts.length === 0) {
    return {};
  }
  const generate: MiseTask = {
    depends: scripts,
    description: 'Run the repository\'s generate:* scripts',
  };

  return Object.fromEntries([
    ...scripts.map((script): readonly [string, MiseTask] => [script, {
      description: `Run the repository's ${script} script`,
      run: scriptCommand(discovery.cli, script),
    }]),
    [Aggregate.generate, generate] as const,
  ].filter(([name]) => !taken.has(name)));
};

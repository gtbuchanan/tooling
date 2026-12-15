import type { Capability } from '#src/core/capability.js';
import { type WorkspaceDiscovery, isGtbBuild } from '#src/core/discovery.js';

/**
 * Depends on turbo, which is what runs the `turbo.json` and package scripts
 * gtb generates: an optional peer of the CLI, so a repository opts into
 * turbo by declaring it in any field the package manager installs. A peer
 * dependency installs nothing at the root, so it doesn't count.
 */
export const turboDependency: Capability = {
  detect: ({ manifest }) =>
    [manifest.dependencies, manifest.devDependencies, manifest.optionalDependencies]
      .some(field => field !== undefined && Object.hasOwn(field, 'turbo')),
  name: 'turbo',
};

/**
 * Whether gtb's turbo build applies: the root builds with gtb and depends on
 * turbo. A repository using turbo without gtb keeps its own `turbo.json`,
 * and one building with gtb but not turbo gets no turbo config to run.
 */
export const isTurboBuild = (discovery: Pick<WorkspaceDiscovery, 'cli' | 'root'>): boolean =>
  isGtbBuild(discovery) && discovery.root.capabilities.has(turboDependency);

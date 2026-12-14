import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import { localeComparer } from '#src/core/sort.js';

/**
 * Every package's `generate:*` scripts, sorted.
 */
export const workspaceGenerateScripts = ({ packages }: WorkspaceDiscovery): readonly string[] =>
  [...new Set(packages.flatMap(pkg => pkg.generateScripts))].toSorted(localeComparer);

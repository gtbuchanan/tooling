import { readdirSync } from 'node:fs';
import path from 'node:path';
import { localeComparer } from '#src/core/sort.js';

/**
 * The bats suite files under `dir`, at any depth, as sorted POSIX paths
 * relative to it.
 */
export const findSuites = (dir: string): readonly string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.bats'))
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .map(file => file.split(path.sep).join('/'))
    .toSorted(localeComparer);

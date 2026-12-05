import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'smol-toml';

/**
 * The file a Cargo package or workspace is declared in.
 */
export const cargoManifestFile = 'Cargo.toml';

/**
 * The parsed `Cargo.toml` in `dir`, or `undefined` where there is none or it
 * isn't TOML, which cargo refuses too.
 */
export const readCargoManifest = (dir: string): unknown => {
  try {
    return parse(readFileSync(path.join(dir, cargoManifestFile), 'utf8'));
  } catch {
    return undefined;
  }
};

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'smol-toml';
import * as v from 'valibot';
import { UnknownRecord } from '#src/core/schemas.js';

const MetadataSchema = v.looseObject({ name: v.pipe(v.string(), v.nonEmpty()) });

const WorkspaceNameSchema = v.looseObject({
  workspace: v.looseObject({ metadata: MetadataSchema }),
});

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

const CrateWorkspaceSchema = v.looseObject({
  package: UnknownRecord,
  workspace: UnknownRecord,
});

/**
 * Whether a manifest declares a workspace whose root is also a crate, a
 * `[workspace]` beside a `[package]`, which turbo doesn't discover.
 */
export const isCrateWorkspace = (manifest: unknown): boolean =>
  v.is(CrateWorkspaceSchema, manifest);

/**
 * Whether a manifest declares the `[workspace.metadata]` `name` turbo names
 * a Cargo workspace's own package by.
 */
export const hasCargoWorkspaceName = (manifest: unknown): boolean =>
  v.is(WorkspaceNameSchema, manifest);

/**
 * The `[workspace.metadata]` `name` a manifest declares, or `undefined`
 * where it declares none.
 */
export const cargoWorkspaceName = (manifest: unknown): string | undefined => {
  const result = v.safeParse(WorkspaceNameSchema, manifest);

  return result.success ? result.output.workspace.metadata.name : undefined;
};

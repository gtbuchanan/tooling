import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { discoverPackage } from '#src/core/discovery.js';
import { capabilities } from '#src/toolchains/index.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { createTempDir, writeJson } from '#test/helpers.js';

const virtualWorkspace = [
  '[workspace]',
  'members = ["crates/*"]',
  '',
  '[workspace.metadata]',
  'name = "acme-rust"',
].join('\n');

/**
 * Discovers a package whose `Cargo.toml` holds `manifest`.
 */
const discover = (manifest: string) => {
  const dir = createTempDir();
  writeJson(dir, 'package.json', {});
  writeFileSync(path.join(dir, 'Cargo.toml'), manifest);

  return discoverPackage(dir, capabilities);
};

describe.concurrent('cargoWorkspace', () => {
  it('holds for a virtual workspace', ({ expect }) => {
    expect(discover(virtualWorkspace).capabilities.has(cargoWorkspace)).toBe(true);
  });

  it('does not hold for a workspace whose root is also a crate', ({ expect }) => {
    const manifest = `[package]\nname = "root"\nversion = "0.1.0"\n\n${virtualWorkspace}`;

    expect(discover(manifest).capabilities.has(cargoWorkspace)).toBe(false);
  });

  it('does not hold for a lone crate', ({ expect }) => {
    const manifest = '[package]\nname = "lone"\nversion = "0.1.0"';

    expect(discover(manifest).capabilities.has(cargoWorkspace)).toBe(false);
  });

  it('does not hold for a Cargo.toml that is not TOML', ({ expect }) => {
    expect(discover('[workspace\n').capabilities.has(cargoWorkspace)).toBe(false);
  });

  it('does not hold for a directory named Cargo.toml', ({ expect }) => {
    const dir = createTempDir();
    writeJson(dir, 'package.json', {});
    mkdirSync(path.join(dir, 'Cargo.toml'));

    expect(discoverPackage(dir, capabilities).capabilities.has(cargoWorkspace)).toBe(false);
  });
});

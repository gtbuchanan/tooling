import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { setDependencyRequirements, setPackageVersion } from '#src/toolchains/rust/cargo-toml.js';

describe.concurrent(setPackageVersion, () => {
  it('leaves every byte but the version as it was', ({ expect }) => {
    const manifest = '# the crate\n[package]\nname = "a"  # kept\nversion = "0.1.0" # bumped\n';

    expect(setPackageVersion(manifest, '0.2.0'))
      .toBe('# the crate\n[package]\nname = "a"  # kept\nversion = "0.2.0" # bumped\n');
  });

  it('throws where the version is inherited', ({ expect }) => {
    expect(() => setPackageVersion('[package]\nversion.workspace = true\n', '0.2.0'))
      .toThrow(/no version string/v);
  });
});

describe.concurrent(setDependencyRequirements, () => {
  it('updates a target-specific declaration', ({ expect }) => {
    const key = build.packageName();
    const table = "[target.'cfg(unix)'.dependencies]";
    const manifest = `${table}\n${key} = { path = "../a", version = "0.1.0" }\n`;

    expect(setDependencyRequirements(manifest, new Map([[key, '0.2.0']]), 'member'))
      .toBe(`${table}\n${key} = { path = "../a", version = "0.2.0" }\n`);
  });

  it('leaves a same-named key outside the dependency tables alone', ({ expect }) => {
    const key = build.packageName();
    const manifest = `[features]\n${key} = { version = "0.1.0" }\n[dependencies]\n` +
      `${key} = { path = "../a", version = "0.1.0" }\n`;

    expect(setDependencyRequirements(manifest, new Map([[key, '0.2.0']]), 'member'))
      .toBe(`[features]\n${key} = { version = "0.1.0" }\n[dependencies]\n` +
        `${key} = { path = "../a", version = "0.2.0" }\n`);
  });

  it('throws for a key declared without a version', ({ expect }) => {
    const key = build.packageName();

    expect(() => setDependencyRequirements(
      `[dependencies]\n${key} = { path = "../a" }\n`,
      new Map([[key, '0.2.0']]),
      'member',
    )).toThrow(key);
  });
});

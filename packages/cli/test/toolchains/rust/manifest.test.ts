import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { cargoWorkspaceName } from '#src/toolchains/rust/manifest.js';

describe.concurrent(cargoWorkspaceName, () => {
  it('reads the workspace metadata name', ({ expect }) => {
    const name = build.packageName();

    expect(cargoWorkspaceName({ workspace: { metadata: { name } } })).toBe(name);
  });

  it('has no name for a workspace without metadata', ({ expect }) => {
    expect(cargoWorkspaceName({ workspace: { members: ['crates/*'] } })).toBeUndefined();
  });

  it('has no name for an empty metadata name', ({ expect }) => {
    expect(cargoWorkspaceName({ workspace: { metadata: { name: '' } } })).toBeUndefined();
  });
});

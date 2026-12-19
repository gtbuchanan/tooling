import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import { hkMiseConfig } from '#src/toolchains/hk/mise-config.js';
import { cliOnPath } from '#test/helpers.js';

const root = { hkFiles: ['hk.pkl'] };

describe.concurrent(hkMiseConfig, () => {
  it('runs gtb through pnpm exec in a repo depending on the CLI', ({ expect }) => {
    const config = hkMiseConfig({ cli: { kind: 'dependency', packageManager: 'pnpm' }, root });

    expect(config?.tasks).toMatchObject({
      'hk:all': { run: 'pnpm exec gtb hk all' },
      'hk:base': { run: 'pnpm exec gtb hk base' },
    });
  });

  it('uses the gtb script shim when the CLI is the workspace\'s', ({ expect }) => {
    const cli: CliSource = { dir: '/fake/root/cli', kind: 'workspace', packageManager: 'pnpm' };
    const config = hkMiseConfig({ cli, root });

    expect(config?.tasks).toMatchObject({
      'hk:all': { run: 'pnpm run gtb hk all' },
      'hk:base': { run: 'pnpm run gtb hk base' },
    });
  });

  it('uses bare gtb (mise npm: backend) for an hk-only adopter', ({ expect }) => {
    const config = hkMiseConfig({ cli: cliOnPath, root });

    expect(config?.tasks).toMatchObject({
      'hk:all': { run: 'gtb hk all' },
      'hk:base': { run: 'gtb hk base' },
    });
  });

  it('contributes nothing to a repo without an hk config', ({ expect }) => {
    const cli: CliSource = { kind: 'dependency', packageManager: 'pnpm' };

    expect(hkMiseConfig({ cli, root: { hkFiles: [] } })).toBeUndefined();
  });
});

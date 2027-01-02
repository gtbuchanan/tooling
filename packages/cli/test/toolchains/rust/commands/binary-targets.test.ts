import { describe, it } from 'vitest';
import { hostTargetOf } from '#src/toolchains/rust/commands/binary-targets.js';
import { linux } from '#test/toolchains/rust/commands/binary-pack-fixtures.js';

describe.concurrent(hostTargetOf, () => {
  it('reads the host target from rustc\'s verbose version', ({ expect }) => {
    const output = [
      'rustc 1.100.0 (abc 2026-01-01)',
      'binary: rustc',
      `host: ${linux}`,
      'release: 1.100.0',
    ].join('\n');

    expect(hostTargetOf(output)).toBe(linux);
  });

  it('reads no target from output without a host line', ({ expect }) => {
    expect(hostTargetOf('rustc 1.100.0\n')).toBeUndefined();
  });
});

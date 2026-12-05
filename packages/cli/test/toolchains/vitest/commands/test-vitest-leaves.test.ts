import { type CommandDef, runCommand } from 'citty';
import { describe, it, vi } from 'vitest';

vi.mock(import('#src/core/process.js'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, run: vi.fn<typeof actual.run>() };
});

const { run } = await import('#src/core/process.js');
const { testVitestE2e } = await import('#src/toolchains/vitest/commands/test-vitest-e2e.js');
const { testVitestFast } = await import('#src/toolchains/vitest/commands/test-vitest-fast.js');
const { testVitestSlow } = await import('#src/toolchains/vitest/commands/test-vitest-slow.js');

const mockRun = vi.mocked(run);

const invoke = async (
  command: CommandDef,
  rawArgs: readonly string[],
): Promise<readonly string[]> => {
  await runCommand(command, { rawArgs: [...rawArgs] });
  const lastCall = mockRun.mock.calls.at(-1);
  return lastCall === undefined ? [] : lastCall[1]?.args ?? [];
};

const commands = [
  { command: testVitestE2e, name: 'test:vitest:e2e' },
  { command: testVitestFast, name: 'test:vitest:fast' },
  { command: testVitestSlow, name: 'test:vitest:slow' },
];

describe.for(commands)('$name', ({ command }) => {
  it('fails .only and missing snapshots wherever it runs', async ({ expect }) => {
    const args = await invoke(command, []);

    expect(args).toStrictEqual(
      expect.arrayContaining(['--allowOnly=false', '--update=none']),
    );
  });

  it('lets a forwarded -u replace the snapshot pin', async ({ expect }) => {
    const args = await invoke(command, ['-u']);
    const pinnable = args.filter(arg => /^(?:-u|--update|--allowOnly)/v.test(arg));

    expect(pinnable).toStrictEqual(['--allowOnly=false', '-u']);
  });
});

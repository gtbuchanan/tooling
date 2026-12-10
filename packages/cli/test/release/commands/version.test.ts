import { describe, it } from 'vitest';
import { executeVersion } from '#src/release/commands/version.js';

interface RunCall {
  readonly args: readonly string[];
  readonly command: string;
}

describe.concurrent(executeVersion, () => {
  it('awaits changeset version before the sync', async ({ expect }) => {
    const order: string[] = [];
    let hasRunFinished = false;

    await executeVersion({
      run: async () => {
        order.push('run:start');
        await Promise.resolve();
        hasRunFinished = true;
        order.push('run:end');
      },
      // `sync` must not start until `run` settled
      sync: async () => {
        expect(hasRunFinished).toBe(true);

        order.push('sync');
        await Promise.resolve();
      },
    });

    expect(order.slice(0, 3)).toStrictEqual(['run:start', 'run:end', 'sync']);
  });

  it('fixes the unstaged files with hk after the sync', async ({ expect }) => {
    const calls: (RunCall | 'sync')[] = [];

    await executeVersion({
      run: async (command, options) => {
        await Promise.resolve();
        calls.push({ args: options?.args ?? [], command });
      },
      sync: async () => {
        calls.push('sync');
        await Promise.resolve();
      },
    });

    expect(calls).toStrictEqual([
      { args: ['exec', 'changeset', 'version'], command: 'pnpm' },
      'sync',
      { args: ['fix', '--unstaged'], command: 'hk' },
    ]);
  });

  // The fix runs over what the sync wrote, so it can't start until the sync settles
  it('waits for the sync to finish before hk fix', async ({ expect }) => {
    const order: string[] = [];

    await executeVersion({
      run: async (command) => {
        await Promise.resolve();
        order.push(command);
      },
      sync: async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
        order.push('sync:end');
      },
    });

    expect(order).toStrictEqual(['pnpm', 'sync:end', 'hk']);
  });
});

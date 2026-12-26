import { describe, it } from 'vitest';
import { executeVersion } from '#src/release/commands/version.js';

interface RunCall {
  readonly args: readonly string[];
  readonly command: string;
}

const settle = (): Promise<void> => Promise.resolve();

describe.concurrent(executeVersion, () => {
  it('awaits the changesets before the sync', async ({ expect }) => {
    const order: string[] = [];
    let hasApplied = false;

    await executeVersion({
      applyChangesets: async () => {
        order.push('apply:start');
        await Promise.resolve();
        hasApplied = true;
        order.push('apply:end');
      },
      run: settle,
      // `sync` must not start until the changesets are applied
      sync: async () => {
        expect(hasApplied).toBe(true);

        order.push('sync');
        await Promise.resolve();
      },
    });

    expect(order).toStrictEqual(['apply:start', 'apply:end', 'sync']);
  });

  it('fixes the unstaged files with hk after the sync', async ({ expect }) => {
    const calls: (RunCall | 'apply' | 'sync')[] = [];

    await executeVersion({
      applyChangesets: async () => {
        calls.push('apply');
        await Promise.resolve();
      },
      run: async (command, options) => {
        await Promise.resolve();
        calls.push({ args: options?.args ?? [], command });
      },
      sync: async () => {
        calls.push('sync');
        await Promise.resolve();
      },
    });

    expect(calls).toStrictEqual(['apply', 'sync', { args: ['fix', '--unstaged'], command: 'hk' }]);
  });

  // The fix runs over what the sync wrote, so it can't start until the sync settles
  it('waits for the sync to finish before hk fix', async ({ expect }) => {
    const order: string[] = [];

    await executeVersion({
      applyChangesets: settle,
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

    expect(order).toStrictEqual(['sync:end', 'hk']);
  });
});

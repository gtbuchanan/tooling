import { describe, it } from 'vitest';
import { mapConcurrent } from '#src/core/concurrency.js';

// A task that records how many tasks are running when it starts
const tracker = () => {
  let active = 0;
  let peak = 0;
  const task = async (value: number): Promise<number> => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    active -= 1;
    return value * 2;
  };
  return { peak: () => peak, task };
};

describe.concurrent(mapConcurrent, () => {
  it('runs no more than the limit at once', async ({ expect }) => {
    const { peak, task } = tracker();

    await mapConcurrent([1, 2, 3, 4, 5, 6, 7], 3, task);

    expect(peak()).toBe(3);
  });

  it('resolves results in input order', async ({ expect }) => {
    const { task } = tracker();

    await expect(mapConcurrent([3, 1, 2], 2, task)).resolves.toStrictEqual([6, 2, 4]);
  });

  it('runs every item once', async ({ expect }) => {
    const seen: number[] = [];

    await mapConcurrent([1, 2, 3, 4], 2, (value) => {
      seen.push(value);
      return Promise.resolve(value);
    });

    expect(seen.toSorted((left, right) => left - right)).toStrictEqual([1, 2, 3, 4]);
  });
});

import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { turboAggregateTasks } from '#src/toolchains/mise/aggregates.js';

const gtbCommand = (): string => `${faker.lorem.word()} ${faker.lorem.word()}`;

describe.concurrent(turboAggregateTasks, () => {
  it('runs an aggregate turbo declares through its turbo namesake', ({ expect }) => {
    const gtb = gtbCommand();

    const tasks = turboAggregateTasks(new Set(['check']), [], gtb);

    expect(tasks).toHaveProperty(['check', 'run'], `${gtb} turbo run check`);
  });

  it('runs an aggregate turbo declares only at the root', ({ expect }) => {
    const tasks = turboAggregateTasks(new Set(['//#build']), [], gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['build']);
  });

  it('leaves out an aggregate turbo does not declare', ({ expect }) => {
    const tasks = turboAggregateTasks(new Set(['check']), [], gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['check']);
  });

  it('leaves out an aggregate the repository defines itself', ({ expect }) => {
    const tasks = turboAggregateTasks(new Set(['build', 'check']), ['check'], gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['build']);
  });

  it('lists the aggregates in name order', ({ expect }) => {
    const declared = new Set(['test:slow', 'check', 'build:ci', 'test:e2e', 'build']);

    const tasks = turboAggregateTasks(declared, [], gtbCommand());

    expect(Object.keys(tasks))
      .toStrictEqual(['build', 'build:ci', 'check', 'test:e2e', 'test:slow']);
  });
});

import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import {
  type RepositoryTask,
  miseAggregateTasks,
  sharedWithTurbo,
} from '#src/toolchains/mise/aggregates.js';

const gtbCommand = (): string => `${faker.lorem.word()} ${faker.lorem.word()}`;

// The repository's tasks, as the probe lists them, without aliases
const named = (...names: readonly string[]): readonly RepositoryTask[] =>
  names.map(name => ({ aliases: [], name }));

// A task in each category
const inEveryCategory = named(
  'compile:a',
  'lint:b',
  'pack:c',
  'test:d:e2e',
  'test:e:fast',
  'test:f:slow',
  'typecheck:g',
);

describe.concurrent(miseAggregateTasks, () => {
  it('runs an aggregate turbo declares through its turbo namesake', ({ expect }) => {
    const gtb = gtbCommand();

    const tasks = miseAggregateTasks(new Set(['check']), [], gtb);

    expect(tasks).toHaveProperty(['check', 'run'], `${gtb} turbo run check`);
  });

  it('runs an aggregate turbo declares only at the root', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['//#build']), [], gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['build']);
  });

  it('leaves out an aggregate turbo does not declare', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['check']), [], gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['check']);
  });

  it('leaves out an aggregate the repository defines itself', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['build', 'check']), named('check'), gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['build']);
  });

  it('lists the aggregates in name order', ({ expect }) => {
    const declared = new Set(['test:slow', 'check', 'build:ci', 'test:e2e', 'build']);

    const tasks = miseAggregateTasks(declared, [], gtbCommand());

    expect(Object.keys(tasks))
      .toStrictEqual(['build', 'build:ci', 'check', 'test:e2e', 'test:slow']);
  });

  /*
   * A repository's own task joins its aggregate by name, as turbo's leaves do,
   * and runs once turbo has built what it might test
   */
  it('runs the repository\'s tasks each category names after turbo', ({ expect }) => {
    const repositoryTasks = named('lint:x', 'test:y:fast');

    const tasks = miseAggregateTasks(new Set(['check']), repositoryTasks, gtbCommand());

    expect(tasks).toHaveProperty(['check', 'depends_post'], ['lint:*', 'test:*:fast']);
  });

  it('leaves out an aggregate the repository runs by an alias', ({ expect }) => {
    const repositoryTasks = [{ aliases: ['check'], name: faker.lorem.word() }];

    const tasks = miseAggregateTasks(new Set(['build', 'check']), repositoryTasks, gtbCommand());

    expect(Object.keys(tasks)).toStrictEqual(['build']);
  });

  // mise's glob reaches an alias without running the task behind it
  it('leaves out a category only an alias fills', ({ expect }) => {
    const repositoryTasks = [{ aliases: ['lint:x'], name: faker.lorem.word() }];

    const tasks = miseAggregateTasks(new Set(['check']), repositoryTasks, gtbCommand());

    expect(tasks).not.toHaveProperty(['check', 'depends_post']);
  });

  // mise fails a run whose depends glob matches no task
  it('leaves out a category no task fills', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['check']), named('typecheck:x'), gtbCommand());

    expect(tasks).toHaveProperty(['check', 'depends_post'], ['typecheck:*']);
  });

  it('gives an aggregate without members no depends', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['check']), [], gtbCommand());

    expect(tasks).not.toHaveProperty(['check', 'depends_post']);
  });

  // A glob's * matches one segment of a task's name
  it('leaves out a task with more segments than the category', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(['check']), named('lint:x:y'), gtbCommand());

    expect(tasks).not.toHaveProperty(['check', 'depends_post']);
  });

  it('generates an aggregate turbo lacks where the repository fills it', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(), named('test:x:slow'), gtbCommand());

    expect(tasks).toStrictEqual({
      'build': { depends: ['test:*:slow'], description: 'Run the repository\'s build tasks' },
      'test:slow': {
        depends: ['test:*:slow'],
        description: 'Run the repository\'s test:slow tasks',
      },
    });
  });

  it('gives build:ci the categories of check, compile and pack', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(), inEveryCategory, gtbCommand());

    expect(tasks).toHaveProperty(
      ['build:ci', 'depends'],
      ['compile:*', 'lint:*', 'pack:*', 'test:*:fast', 'typecheck:*'],
    );
  });

  it('gives build every category', ({ expect }) => {
    const tasks = miseAggregateTasks(new Set(), inEveryCategory, gtbCommand());

    expect(tasks).toHaveProperty(['build', 'depends'], [
      'compile:*',
      'lint:*',
      'pack:*',
      'test:*:e2e',
      'test:*:fast',
      'test:*:slow',
      'typecheck:*',
    ]);
  });
});

describe.concurrent(sharedWithTurbo, () => {
  it('lists a task the repository and turbo both define', ({ expect }) => {
    expect(sharedWithTurbo(new Set(['typecheck:ts']), named('typecheck:ts')))
      .toStrictEqual(['typecheck:ts']);
  });

  it('lists a task turbo declares only at the root', ({ expect }) => {
    expect(sharedWithTurbo(new Set(['//#lint:eslint']), named('lint:eslint')))
      .toStrictEqual(['lint:eslint']);
  });

  // An aggregate never runs it, so nothing runs it twice
  it('leaves out a task no aggregate collects', ({ expect }) => {
    expect(sharedWithTurbo(new Set(['generate:x']), named('generate:x'))).toStrictEqual([]);
  });
});

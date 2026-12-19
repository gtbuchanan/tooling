import { describe, it } from 'vitest';
import { hasMembers } from '#src/toolchains/mise/task-info.js';

// What `mise tasks info <task> --json` prints, as far as members go
const infoOf = (depends: readonly string[], dependsPost: readonly string[]): string =>
  JSON.stringify({ depends, depends_post: dependsPost, name: 'build:ci' });

describe.concurrent(hasMembers, () => {
  // A turbo build runs the repository's tasks after turbo's namesake
  it('counts the tasks run after the aggregate\'s own', ({ expect }) => {
    expect(hasMembers(infoOf([], ['test:*:fast']))).toBe(true);
  });

  // A build without turbo runs the repository's tasks alone
  it('counts the tasks run before the aggregate\'s own', ({ expect }) => {
    expect(hasMembers(infoOf(['lint:*'], []))).toBe(true);
  });

  it('finds no members in an aggregate running only turbo', ({ expect }) => {
    expect(hasMembers(infoOf([], []))).toBe(false);
  });

  it('finds no members in output it cannot read', ({ expect }) => {
    expect(hasMembers('mise ERROR Task not found')).toBe(false);
  });
});

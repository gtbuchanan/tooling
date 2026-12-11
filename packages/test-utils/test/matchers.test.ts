import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { toSucceed } from '#src/lib/matchers.js';

const commandResult = (exitCode: number) => ({
  exitCode,
  stderr: faker.lorem.sentence(),
  stdout: faker.lorem.sentence(),
});

describe.concurrent(toSucceed, () => {
  it('passes on exit code 0', ({ expect }) => {
    const result = toSucceed(commandResult(0));

    expect(result.pass).toBe(true);
  });

  it('fails on a non-zero exit code', ({ expect }) => {
    const result = toSucceed(commandResult(faker.number.int({ max: 255, min: 1 })));

    expect(result.pass).toBe(false);
  });

  it('names the exit code when it fails', ({ expect }) => {
    const exitCode = faker.number.int({ max: 255, min: 1 });

    const result = toSucceed(commandResult(exitCode));

    expect(result.message()).toContain(`exited with ${String(exitCode)}`);
  });

  it('prints both streams when it fails', ({ expect }) => {
    const received = commandResult(1);

    const result = toSucceed(received);

    expect(result.message()).toSatisfy(
      (message: string) => message.includes(received.stdout) && message.includes(received.stderr),
    );
  });

  // Under `.not`, vitest prints the message when `pass` is true.
  it('prints both streams when a negated assertion fails', ({ expect }) => {
    const received = commandResult(0);

    const result = toSucceed(received);

    expect(result.message()).toSatisfy(
      (message: string) => message.includes(received.stdout) && message.includes(received.stderr),
    );
  });

  it('marks an empty stream rather than printing nothing', ({ expect }) => {
    const result = toSucceed({ exitCode: 1, stderr: '', stdout: '' });

    expect(result.message()).toContain('(empty)');
  });

  // A returned failure would pass under `.not`; see the matcher for why
  it('throws on a value that is not a command result', ({ expect }) => {
    expect(() => toSucceed({ code: 0 })).toThrow(TypeError);
  });

  it('names the type of a value that is not a command result', ({ expect }) => {
    expect(() => toSucceed(Promise.resolve())).toThrow('Promise');
  });
});

describe.concurrent('expect().toSucceed', () => {
  it('reports the streams of a failed command through expect', ({ expect }) => {
    const received = commandResult(1);

    expect(() => {
      expect(received).toSucceed();
    }).toThrow(received.stderr);
  });
});

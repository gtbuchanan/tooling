import { inspect } from 'node:util';
import * as v from 'valibot';

/**
 * What a matcher returns to `expect.extend`: whether the assertion held, and
 * the message to print when it didn't (under `.not`, when it did).
 */
export interface MatcherResult {
  readonly message: () => string;
  readonly pass: boolean;
}

const CommandResultSchema = v.object({
  exitCode: v.number(),
  stderr: v.string(),
  stdout: v.string(),
});

const formatStream = (name: string, content: string): string =>
  `${name}:\n${content.trim() === '' ? '(empty)' : content.trimEnd()}`;

/**
 * Asserts a command result exited with code 0.
 *
 * vitest's `toMatchObject` diffs only the keys the expected object names, so
 * `toMatchObject({ exitCode: 0 })` reports a failure as the exit code alone and
 * omits the streams that explain it. This prints both, in either direction:
 * under `.not`, vitest prints the message when the command succeeded.
 */
export const toSucceed = (received: unknown): MatcherResult => {
  const parsed = v.safeParse(CommandResultSchema, received);
  if (!parsed.success) {
    /*
     * Thrown rather than returned as a failure, which `.not` would invert into
     * a pass: a dropped `await` hands this a Promise, and a negated assertion
     * would then hold without checking any command.
     */
    throw new TypeError(`expected a command result, got ${inspect(received)}`);
  }
  const { exitCode, stderr, stdout } = parsed.output;
  const isSuccess = exitCode === 0;
  const expectation = isSuccess ? 'not to succeed' : 'to succeed';
  return {
    message: () => [
      `expected the command ${expectation}, but it exited with ${String(exitCode)}`,
      '',
      formatStream('stdout', stdout),
      '',
      formatStream('stderr', stderr),
    ].join('\n'),
    pass: isSuccess,
  };
};

/*
 * A vitest setup file: registers the command-result matchers on `expect`.
 * Wire it in through `setupFiles` from `@gtbuchanan/test-utils/vitest`, which
 * also declares the matchers' types.
 */
import { expect } from 'vitest';
import { toSucceed } from './lib/matchers.ts';

expect.extend({ toSucceed });

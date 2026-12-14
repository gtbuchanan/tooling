import { mergeConfig } from 'vitest/config';
import { configurePackage } from '../vitest-config/src/configure.ts';
import { setupFiles } from './src/vitest.ts';

/*
 * The `runCommand` tests spawn real child processes: ~170ms each when the
 * suite runs alone, past vitest's 5s default once the rest of `gtb turbo run check`
 * is competing for the same cores. See `eslint-config/vitest.config.ts` for
 * why the bound moves rather than the concurrency, and what that trades away.
 */
export default mergeConfig(
  configurePackage({ testTimeout: 20_000 }),
  { test: { setupFiles: [...setupFiles] } },
);

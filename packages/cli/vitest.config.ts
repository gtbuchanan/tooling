import { setupFiles } from '@gtbuchanan/test-utils/vitest';
import { configurePackage } from '@gtbuchanan/vitest-config/configure';
import { mergeConfig } from 'vitest/config';

/*
 * Many tests build workspace fixtures on disk and run sync or task generation
 * over them, which times out under a full `gtb turbo run check`. See "Vitest usage
 * specifics" in AGENTS.md.
 */
export default mergeConfig(
  configurePackage({ testTimeout: 20_000 }),
  { test: { setupFiles: [...setupFiles] } },
);

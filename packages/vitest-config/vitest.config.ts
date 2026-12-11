import { setupFiles } from '@gtbuchanan/test-utils/vitest';
import { mergeConfig } from 'vitest/config';
import { configurePackage } from './src/configure.ts';

export default mergeConfig(
  configurePackage(),
  { test: { setupFiles: [...setupFiles] } },
);

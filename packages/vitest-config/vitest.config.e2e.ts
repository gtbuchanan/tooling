import { setupFiles } from '@gtbuchanan/test-utils/vitest';
import { mergeConfig } from 'vitest/config';
import { configureEndToEndPackage } from './src/configure-e2e.ts';

export default mergeConfig(
  configureEndToEndPackage(),
  { test: { setupFiles: [...setupFiles] } },
);

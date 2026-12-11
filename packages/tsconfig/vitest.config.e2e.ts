import { setupFiles } from '@gtbuchanan/test-utils/vitest';
import { configureEndToEndPackage } from '@gtbuchanan/vitest-config/configure-e2e';
import { mergeConfig } from 'vitest/config';

export default mergeConfig(
  configureEndToEndPackage(),
  { test: { setupFiles: [...setupFiles] } },
);

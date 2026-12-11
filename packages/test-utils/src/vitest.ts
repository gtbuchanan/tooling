import { fileURLToPath } from 'node:url';

/*
 * Declared here rather than beside the `expect.extend` call, because the setup
 * file is reached only by path, which no type checker follows. Every package
 * that registers the matchers imports this module from its vitest config, so
 * the types arrive with the registration.
 */
declare module 'vitest' {
  /* eslint-disable-next-line @typescript-eslint/no-unused-vars --
     An augmentation must repeat vitest's type parameters exactly */
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    /**
     * Asserts a command result exited with code 0, printing its exit code,
     * stdout and stderr when it didn't (or, under `.not`, when it did).
     */
    readonly toSucceed: () => R;
  }
}

/**
 * Setup files that register the test-utils matchers. Merge into a package's
 * vitest config so `expect(result).toSucceed()` works in every test file.
 * A published config package can't add these itself, since this package is
 * private.
 */
export const setupFiles: readonly string[] = [
  fileURLToPath(new URL('matchers.ts', import.meta.url)),
];

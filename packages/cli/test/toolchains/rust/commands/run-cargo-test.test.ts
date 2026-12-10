import { describe, it, vi } from 'vitest';

vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mkdirSync: vi.fn<typeof actual.mkdirSync>() };
});

vi.mock(import('#src/core/process.js'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, run: vi.fn<typeof actual.run>() };
});

const { mkdirSync } = await import('node:fs');
const { run } = await import('#src/core/process.js');
const { runCargoTest } = await import('#src/toolchains/rust/commands/test-cargo.js');

const mockMkdirSync = vi.mocked(mkdirSync);
const mockRun = vi.mocked(run);

const isInstalled = (): boolean => true;
const isMissing = (): boolean => false;

describe(runCargoTest, () => {
  it('runs cargo under coverage where cargo-llvm-cov is installed', async ({ expect }) => {
    await runCargoTest('linux', [], isInstalled);

    expect(mockRun).toHaveBeenCalledWith('cargo', {
      args: [
        'llvm-cov',
        '--workspace',
        '--locked',
        '--lcov',
        '--output-path',
        'dist/coverage/cargo/lcov.info',
      ],
    });
  });

  it('creates the report\'s directory before cargo writes into it', async ({ expect }) => {
    await runCargoTest('linux', [], isInstalled);

    expect(mockMkdirSync).toHaveBeenCalledWith('dist/coverage/cargo', { recursive: true });
  });

  it('fails with an install hint where cargo-llvm-cov is missing', async ({ expect }) => {
    await expect(runCargoTest('linux', [], isMissing))
      .rejects.toThrow(/cargo-llvm-cov is not installed/v);
  });

  it('runs nothing where cargo-llvm-cov is missing', async ({ expect }) => {
    await expect(runCargoTest('linux', [], isMissing)).rejects.toThrow(Error);

    expect(mockRun).not.toHaveBeenCalled();
  });

  // Coverage can't run on Termux, so its absence there isn't a problem
  it('never looks for cargo-llvm-cov on Android', async ({ expect }) => {
    const hasLlvmCov = vi.fn<() => boolean>(() => true);

    await runCargoTest('android', [], hasLlvmCov);

    expect(hasLlvmCov).not.toHaveBeenCalled();
  });
});

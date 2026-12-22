import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import type { Logger } from '#src/core/logger.js';
import type { ExecResult } from '#src/core/process.js';
import { runSuites, suiteLimit } from '#src/toolchains/bats/runner.js';

const suiteName = (): string => `${faker.string.uuid()}.bats`;

// A logger that keeps each line it's handed, by stream
const recordingLogger = () => {
  const info: string[] = [];
  const error: string[] = [];
  const logger: Logger = {
    error: (...args) => {
      error.push(args.join(' '));
    },
    info: (...args) => {
      info.push(args.join(' '));
    },
  };
  return { error, info, logger };
};

// Each suite exits with the code named for it, printing its own name
const exitCodes = (codes: ReadonlyMap<string, number> = new Map()) =>
  (file: string): Promise<ExecResult> =>
    Promise.resolve({ exitCode: codes.get(file) ?? 0, stderr: '', stdout: `ran ${file}` });

describe.concurrent(runSuites, () => {
  it.for([0, 1, 2])('logs suite %i\'s output', async (index, { expect }) => {
    const suites = [suiteName(), suiteName(), suiteName()];
    const { info, logger } = recordingLogger();

    await runSuites({ limit: 2, logger, runSuite: exitCodes(), suites });

    expect(info.join('\n')).toContain(`ran ${suites[index] ?? ''}`);
  });

  // A run killed on a CI timeout then shows which suite never finished
  it('logs each suite as it starts', async ({ expect }) => {
    const suite = suiteName();
    const { info, logger } = recordingLogger();
    let wasLoggedBeforeRun = false;
    const runSuite = (file: string): Promise<ExecResult> => {
      wasLoggedBeforeRun = info.includes(`# started ${file}`);
      return exitCodes()(file);
    };

    await runSuites({ limit: 1, logger, runSuite, suites: [suite] });

    expect(wasLoggedBeforeRun).toBe(true);
  });

  it('logs a suite\'s stderr as an error', async ({ expect }) => {
    const suite = suiteName();
    const { error, logger } = recordingLogger();

    await runSuites({
      limit: 1,
      logger,
      runSuite: () => Promise.resolve({ exitCode: 0, stderr: 'bats: warning', stdout: '' }),
      suites: [suite],
    });

    expect(error.join('\n')).toContain('bats: warning');
  });

  it('resolves when every suite passes', async ({ expect }) => {
    const { logger } = recordingLogger();

    await expect(runSuites({
      limit: 2,
      logger,
      runSuite: exitCodes(),
      suites: [suiteName(), suiteName()],
    })).resolves.toBeUndefined();
  });

  it('rejects naming each failed suite', async ({ expect }) => {
    const [passed, first, second] = [suiteName(), suiteName(), suiteName()];
    const { logger } = recordingLogger();

    const result = runSuites({
      limit: 2,
      logger,
      runSuite: exitCodes(new Map([[first, 1], [second, 1]])),
      suites: [passed, first, second],
    });

    await expect(result).rejects.toThrow(`${first}, ${second}`);
  });

  // One failure doesn't stop the others, so a run reports every failure at once
  it('runs every suite after one fails', async ({ expect }) => {
    const [failing, later] = [suiteName(), suiteName()];
    const { info, logger } = recordingLogger();

    const result = runSuites({
      limit: 1,
      logger,
      runSuite: exitCodes(new Map([[failing, 1]])),
      suites: [failing, later],
    });

    await expect(result).rejects.toThrow(failing);
    expect(info.join('\n')).toContain(`ran ${later}`);
  });

  // A suite whose shell can't start is a failure, not a reason to abandon the rest
  it('runs every suite after one fails to start', async ({ expect }) => {
    const [unstartable, later] = [suiteName(), suiteName()];
    const { info, logger } = recordingLogger();
    const runSuite = (file: string): Promise<ExecResult> =>
      (file === unstartable
        ? Promise.reject(new Error('spawn EAGAIN'))
        : exitCodes()(file));

    const result = runSuites({ limit: 1, logger, runSuite, suites: [unstartable, later] });

    await expect(result).rejects.toThrow(unstartable);
    expect(info.join('\n')).toContain(`ran ${later}`);
  });
});

describe.concurrent(suiteLimit, () => {
  it('runs a suite per core', ({ expect }) => {
    const cores = faker.number.int({ max: 64, min: 2 });

    expect(suiteLimit({}, cores)).toBe(cores);
  });

  // Suites that share state, or a memory-tight device, opt out the way bats does
  it('runs one suite at a time where bats\' opt-out is set', ({ expect }) => {
    const cores = faker.number.int({ max: 64, min: 2 });

    expect(suiteLimit({ BATS_NO_PARALLELIZE_ACROSS_FILES: '1' }, cores)).toBe(1);
  });

  it('ignores the opt-out set empty', ({ expect }) => {
    const cores = faker.number.int({ max: 64, min: 2 });

    expect(suiteLimit({ BATS_NO_PARALLELIZE_ACROSS_FILES: '' }, cores)).toBe(cores);
  });
});

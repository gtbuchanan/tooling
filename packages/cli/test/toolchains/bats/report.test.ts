import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { type SuiteRun, failedSuites, suiteReport } from '#src/toolchains/bats/report.js';

const suiteName = (): string => `${faker.string.uuid()}.bats`;

const run = (file: string, exitCode: number, stdout = ''): SuiteRun =>
  ({ file, result: { exitCode, stderr: '', stdout } });

describe.concurrent(suiteReport, () => {
  it('heads the block with the suite\'s file', ({ expect }) => {
    const suite = suiteName();
    const report = suiteReport(run(suite, 0, faker.lorem.sentence()));

    expect(report.split('\n', 1)[0]).toContain(suite);
  });

  it('carries the suite\'s output', ({ expect }) => {
    const output = faker.lorem.sentence();
    const report = suiteReport(run(suiteName(), 0, output));

    expect(report).toContain(output);
  });
});

describe.concurrent(failedSuites, () => {
  it('names each suite that exited non-zero', ({ expect }) => {
    const [passed, failed, crashed] = [suiteName(), suiteName(), suiteName()];
    const runs = [run(passed, 0), run(failed, 1), run(crashed, 2)];

    expect(failedSuites(runs)).toStrictEqual([failed, crashed]);
  });

  it('names none when every suite passed', ({ expect }) => {
    const runs = [run(suiteName(), 0), run(suiteName(), 0)];

    expect(failedSuites(runs)).toStrictEqual([]);
  });
});

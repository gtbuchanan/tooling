import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { cargoCoverageReport, planCargoTest } from '#src/toolchains/rust/commands/test-cargo.js';

describe.concurrent(planCargoTest, () => {
  it('runs the workspace\'s tests under coverage into the declared report', ({ expect }) => {
    expect(planCargoTest('linux', true, [])).toStrictEqual({
      args: [
        'llvm-cov',
        '--workspace',
        '--locked',
        '--lcov',
        '--output-path',
        cargoCoverageReport.path,
      ],
      kind: 'run',
    });
  });

  // Termux's rust can't run instrumented binaries (termux/termux-packages#34019)
  it('runs the workspace\'s tests without coverage on Android', ({ expect }) => {
    expect(planCargoTest('android', false, []))
      .toStrictEqual({ args: ['test', '--workspace', '--locked'], kind: 'run' });
  });

  it('runs without coverage on Android even where cargo-llvm-cov is installed', ({ expect }) => {
    expect(planCargoTest('android', true, [])).toHaveProperty(['args', 0], 'test');
  });

  it('says how to install the coverage tools where cargo-llvm-cov is missing', ({ expect }) => {
    const plan = planCargoTest('linux', false, []);

    expect(plan).toHaveProperty(
      'message',
      expect.stringMatching(/cargo-llvm-cov[\s\S]*llvm-tools-preview/v),
    );
  });

  it('passes extra arguments after its own', ({ expect }) => {
    const extra = [`--${build.packageName()}`];

    expect(planCargoTest('linux', true, extra))
      .toHaveProperty('args', expect.arrayContaining(extra));
  });
});

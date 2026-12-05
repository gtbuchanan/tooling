import { describe, it } from 'vitest';
import { pinnedCiDefaults } from '#src/toolchains/vitest/ci-defaults.js';

describe.concurrent(pinnedCiDefaults, () => {
  it('fails .only and missing snapshots when no override is given', ({ expect }) => {
    expect(pinnedCiDefaults([])).toStrictEqual(['--allowOnly=false', '--update=none']);
  });

  it('defers to an explicit --allowOnly', ({ expect }) => {
    expect(pinnedCiDefaults(['--allowOnly'])).toStrictEqual(['--update=none']);
  });

  it('defers to --allowOnly with a value', ({ expect }) => {
    expect(pinnedCiDefaults(['--allowOnly=true'])).toStrictEqual(['--update=none']);
  });

  it('defers to --no-allowOnly', ({ expect }) => {
    expect(pinnedCiDefaults(['--no-allowOnly'])).toStrictEqual(['--update=none']);
  });

  it('defers to -u', ({ expect }) => {
    expect(pinnedCiDefaults(['-u'])).toStrictEqual(['--allowOnly=false']);
  });

  it('defers to --update', ({ expect }) => {
    expect(pinnedCiDefaults(['--update'])).toStrictEqual(['--allowOnly=false']);
  });

  it('defers to --update with a value', ({ expect }) => {
    expect(pinnedCiDefaults(['--update=new'])).toStrictEqual(['--allowOnly=false']);
  });

  it('keeps both pins when the arguments set neither', ({ expect }) => {
    expect(pinnedCiDefaults(['--silent', 'src/update.test.ts']))
      .toStrictEqual(['--allowOnly=false', '--update=none']);
  });
});

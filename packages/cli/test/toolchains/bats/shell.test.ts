import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { batsScript, batsShell, gitBash } from '#src/toolchains/bats/shell.js';

describe.concurrent(gitBash, () => {
  // What git prints on Windows: forward slashes, under mingw64
  it('finds bash under the Git install\'s bin/', ({ expect }) => {
    expect(gitBash('C:/Program Files/Git/mingw64/libexec/git-core'))
      .toBe(String.raw`C:\Program Files\Git\bin\bash.exe`);
  });
});

const execPath = 'C:/Program Files/Git/mingw64/libexec/git-core';

const unreachable = () => Promise.reject(new Error('git is not installed'));

describe.concurrent(batsShell, () => {
  /*
   * A bare `bash` there resolves by PATH order, and with System32 first it is
   * WSL's, which can't read a Windows path.
   */
  it('takes Git\'s bash on Windows', async ({ expect }) => {
    await expect(batsShell('win32', () => Promise.resolve(execPath)))
      .resolves.toBe(String.raw`C:\Program Files\Git\bin\bash.exe`);
  });

  it('takes bash from PATH elsewhere', async ({ expect }) => {
    await expect(batsShell('linux', () => Promise.resolve(execPath))).resolves.toBe('bash');
  });

  it('asks git nothing elsewhere', async ({ expect }) => {
    await expect(batsShell('android', unreachable)).resolves.toBe('bash');
  });
});

describe.concurrent('batsScript', () => {
  it('is the bats package\'s own script', ({ expect }) => {
    expect(batsScript).toMatch(/[\/\\]bats[\/\\]bin[\/\\]bats$/v);
  });

  it('is a bash script', ({ expect }) => {
    expect(readFileSync(batsScript, 'utf8')).toMatch(/^#!\/usr\/bin\/env bash\n/v);
  });
});

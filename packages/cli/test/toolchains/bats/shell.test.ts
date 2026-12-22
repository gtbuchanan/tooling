import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  bashPath,
  batsLibDirs,
  batsLibPath,
  batsScript,
  batsShell,
  gitBash,
} from '#src/toolchains/bats/shell.js';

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

describe.concurrent(batsScript, () => {
  it('is the bats package\'s own script', ({ expect }) => {
    expect(batsScript()).toMatch(/[\/\\]bats[\/\\]bin[\/\\]bats$/v);
  });

  it('is a bash script', ({ expect }) => {
    expect(readFileSync(batsScript(), 'utf8')).toMatch(/^#!\/usr\/bin\/env bash\n/v);
  });
});

describe.concurrent(bashPath, () => {
  it('spells a Windows drive as Git\'s bash mounts it', ({ expect }) => {
    expect(bashPath('win32', String.raw`C:\Users\me\node_modules`))
      .toBe('/c/Users/me/node_modules');
  });

  it('leaves a path alone elsewhere', ({ expect }) => {
    expect(bashPath('linux', '/home/me/node_modules')).toBe('/home/me/node_modules');
  });
});

describe.concurrent(batsLibPath, () => {
  it('puts gtb\'s libraries ahead of the caller\'s', ({ expect }) => {
    expect(batsLibPath('linux', ['/a', '/b'], '/mine')).toBe('/a:/b:/mine');
  });

  // bats itself falls back to /usr/lib/bats when the variable is unset
  it('keeps bats\' default when the caller set none', ({ expect }) => {
    expect(batsLibPath('linux', ['/a'], undefined)).toBe('/a:/usr/lib/bats');
  });

  it('adds nothing for a caller who emptied it', ({ expect }) => {
    expect(batsLibPath('linux', ['/a'], '')).toBe('/a');
  });

  it('lists a directory once', ({ expect }) => {
    expect(batsLibPath('linux', ['/a', '/a'], '')).toBe('/a');
  });

  // bats splits the list on colons, which a drive letter would cut in two
  it('spells gtb\'s libraries in bash\'s form on Windows', ({ expect }) => {
    expect(batsLibPath('win32', [String.raw`D:\nm`], '')).toBe('/d/nm');
  });
});

describe.concurrent(batsLibDirs, () => {
  it.for(['bats-assert', 'bats-support'])('finds %s', (library, { expect }) => {
    expect(batsLibDirs().some(dir => existsSync(path.join(dir, library, 'load.bash')))).toBe(true);
  });
});

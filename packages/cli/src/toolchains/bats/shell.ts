import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Git for Windows' bash, from the directory `git --exec-path` prints
 * (`<install>/mingw64/libexec/git-core`).
 */
export const gitBash = (execPath: string): string =>
  path.win32.join(execPath, '..', '..', '..', 'bin', 'bash.exe');

/**
 * The bash that runs bats on `platform`.
 * @remarks
 * On Windows a bare `bash` resolves by PATH order, and where System32 comes
 * first it is WSL's, which can't read the Windows path it is handed. Git's own
 * bash is always there, since gtb needs git anyway.
 */
export const batsShell = async (
  platform: NodeJS.Platform,
  gitExecPath: () => Promise<string>,
): Promise<string> => platform === 'win32' ? gitBash(await gitExecPath()) : 'bash';

/**
 * The path to the bats script of the `bats` package gtb depends on.
 * @remarks
 * Run through {@link batsShell} rather than the package's bin, whose Windows
 * shim runs a bare `bash`.
 */
export const batsScript: string = createRequire(import.meta.url).resolve('bats/bin/bats');

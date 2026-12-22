import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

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
 * shim runs a bare `bash`. Resolved when called rather than when the module
 * loads, which every gtb command does, so an install missing bats fails only
 * the task that runs it.
 */
export const batsScript = (): string => require.resolve('bats/bin/bats');

/**
 * `filePath` as the bash from {@link batsShell} spells it on `platform`.
 */
export const bashPath = (platform: NodeJS.Platform, filePath: string): string =>
  platform === 'win32'
    ? filePath
        .replace(/^(?<drive>[a-z]):/iv, (_match, drive: string) => `/${drive.toLowerCase()}`)
        .replaceAll('\\', '/')
    : filePath;

// What bats itself falls back to when the variable is unset
const defaultLibPath = '/usr/lib/bats';

/**
 * The `BATS_LIB_PATH` that finds `libDirs` ahead of what the caller set.
 * @remarks
 * bats splits the list on colons, so on Windows each directory goes in bash's
 * form, where a drive letter would otherwise cut it in two.
 */
export const batsLibPath = (
  platform: NodeJS.Platform,
  libDirs: readonly string[],
  inherited: string = defaultLibPath,
): string => [
  ...new Set(libDirs.map(dir => bashPath(platform, dir))),
  ...(inherited === '' ? [] : [inherited]),
].join(':');

/**
 * The directories holding the bats libraries gtb depends on, each the
 * `node_modules` a library sits in, as `bats_load_library` expects. Resolved
 * when called, for the reason {@link batsScript} is.
 */
export const batsLibDirs = (): readonly string[] => ['bats-assert', 'bats-support']
  .map(library => path.dirname(path.dirname(require.resolve(`${library}/package.json`))));

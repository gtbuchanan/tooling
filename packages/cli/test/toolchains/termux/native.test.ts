import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { run } from '#src/core/process.js';
import {
  missingPackages,
  nativeCommands,
  nativeScript,
  packageFor,
} from '#src/toolchains/termux/native.js';
import { createTempDir } from '#test/helpers.js';

describe.concurrent(nativeCommands, () => {
  it('needs the base tools', ({ expect }) => {
    expect(nativeCommands(false)).toStrictEqual(['git', 'jq', 'mise', 'node', 'npm']);
  });

  it('needs cargo for a Cargo workspace', ({ expect }) => {
    expect(nativeCommands(true)).toContain('cargo');
  });
});

describe.concurrent(packageFor, () => {
  it.for([
    { command: 'cargo', name: 'rust' },
    { command: 'node', name: 'nodejs' },
    { command: 'git', name: 'git' },
  ])('installs $command from $name', ({ command, name }, { expect }) => {
    expect(packageFor(command)).toBe(name);
  });
});

describe.concurrent(missingPackages, () => {
  it('reports a package dpkg does not list', ({ expect }) => {
    expect(missingPackages(['git', 'jq'], 'git\tinstalled\n')).toStrictEqual(['jq']);
  });

  /*
   * Removing a package without purging it leaves it listed as config-files.
   */
  it('reports a package that is listed but not installed', ({ expect }) => {
    expect(missingPackages(['jq'], 'jq\tconfig-files\n')).toStrictEqual(['jq']);
  });

  it('reports nothing when every package is installed', ({ expect }) => {
    expect(missingPackages(['git', 'jq'], 'git\tinstalled\njq\tinstalled\n')).toStrictEqual([]);
  });
});

interface NativeRun {
  readonly command: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  /**
   * The install command's words, joined; empty for none.
   */
  readonly install?: string;
  /**
   * The setup script's path; empty for none.
   */
  readonly setup?: string;
}

/**
 * Runs the script in a directory holding `files`.
 */
const runIn = async (
  { command, files = {}, install = '', setup = '' }: NativeRun,
): Promise<void> => {
  const dir = createTempDir();
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), body);
  }

  await run('sh', {
    args: ['-c', nativeScript, 'gtb-termux', setup, install, ...command],
    cwd: dir,
  });
};

describe.skipIf(process.platform === 'win32')('nativeScript', () => {
  it('runs the command', async ({ expect }) => {
    const out = path.join(createTempDir(), 'out');
    const content = faker.lorem.word();

    await runIn({ command: ['sh', '-c', `printf %s ${content} > "${out}"`] });

    expect(readFileSync(out, 'utf8')).toBe(content);
  });

  /*
   * Sourced rather than run, so what it exports reaches the command.
   */
  it('sources the setup script before the command', async ({ expect }) => {
    const out = path.join(createTempDir(), 'out');
    const value = faker.string.alphanumeric(12);

    await runIn({
      command: ['sh', '-c', `printf %s "$SETUP_VALUE" > "${out}"`],
      files: { 'setup.sh': `export SETUP_VALUE=${value}\n` },
      setup: 'setup.sh',
    });

    expect(readFileSync(out, 'utf8')).toBe(value);
  });

  /*
   * After the setup script, which can configure a registry the install reads.
   */
  it('installs between the setup script and the command', async ({ expect }) => {
    const log = path.join(createTempDir(), 'log');

    await runIn({
      command: ['sh', '-c', `echo command >> "${log}"`],
      files: {
        'install.sh': `echo "install $*" >> "${log}"\n`,
        'setup.sh': `echo setup >> "${log}"\n`,
      },
      install: 'sh install.sh --frozen',
      setup: 'setup.sh',
    });

    expect(readFileSync(log, 'utf8').trim().split('\n'))
      .toStrictEqual(['setup', 'install --frozen', 'command']);
  });

  it('exits with the command\'s code', async ({ expect }) => {
    await expect(runIn({ command: ['sh', '-c', 'exit 4'] }))
      .rejects.toMatchObject({ exitCode: 4 });
  });
});

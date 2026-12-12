import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { pipe } from '#src/core/process.js';
import { containerScript } from '#src/toolchains/termux/container.js';
import { createTempDir } from '#test/helpers.js';

/*
 * Stands in for the commands the script runs that only a Termux userland
 * has, or that would reach the network: each records its arguments in the
 * log. `pkg install` fails its first `PKG_FAILURES` calls.
 */
const stubs = {
  npm: 'echo "npm $*" >> "$STUB_LOG"',
  pkg: [
    'echo "pkg $*" >> "$STUB_LOG"',
    'if [ "$1" = install ]; then',
    '  n=$(($(cat "$STUB_COUNT" 2>/dev/null || echo 0) + 1))',
    '  echo "$n" > "$STUB_COUNT"',
    '  [ "$n" -gt "${PKG_FAILURES:-0}" ]',
    'fi',
  ].join('\n'),
  sleep: 'echo "sleep $*" >> "$STUB_LOG"',
};

interface ScriptRun {
  /**
   * What the stubs recorded, one invocation per line.
   */
  readonly log: () => readonly string[];
  /**
   * Runs the script over a tree holding `file.txt`, with `env` added to its
   * environment.
   */
  readonly run: (
    command: readonly string[],
    env?: Readonly<Record<string, string>>,
  ) => Promise<void>;
  readonly prefix: string;
  readonly work: string;
}

/**
 * A disposable stand-in for a fresh container: a `$PREFIX` with Termux's
 * mirror list, stubs ahead of the host's PATH, and a source tree to stream.
 */
const scriptSandbox = (content: string): ScriptRun => {
  const root = createTempDir();
  const prefix = path.join(root, 'prefix');
  const bin = path.join(root, 'bin');
  const source = path.join(root, 'source');
  const logFile = path.join(root, 'log');
  mkdirSync(path.join(prefix, 'etc', 'termux', 'mirrors'), { recursive: true });
  writeFileSync(path.join(prefix, 'etc', 'termux', 'mirrors', 'default'), '');
  mkdirSync(bin);
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  mkdirSync(source);
  writeFileSync(path.join(source, 'file.txt'), content);
  const work = path.join(root, 'work');

  return {
    log: () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []),
    prefix,
    run: async (command, env = {}) => {
      const variables = Object.entries({
        GTB_TERMUX_PACKAGES: 'nodejs git',
        PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
        PREFIX: prefix,
        STUB_COUNT: path.join(root, 'count'),
        STUB_LOG: logFile,
        ...env,
      }).map(([name, value]) => `${name}=${value}`);

      await pipe(
        { args: ['-c', '-f', '-', '-C', source, 'file.txt'], command: 'tar' },
        {
          args: [...variables, 'sh', '-c', containerScript, 'gtb-termux', work, ...command],
          command: 'env',
        },
        { input: '' },
      );
    },
    work,
  };
};

/**
 * A node command that writes `script`'s result to `out`.
 */
const report = (out: string, script: string): readonly string[] =>
  [process.execPath, '-e', `require("fs").writeFileSync(process.argv[1], String(${script}))`, out];

describe.skipIf(process.platform === 'win32')('containerScript', () => {
  it('runs the command in the unpacked tree', async ({ expect }) => {
    const content = faker.lorem.sentence();
    const sandbox = scriptSandbox(content);
    const out = path.join(createTempDir(), 'out');

    const cwdAndFile = '`${process.cwd()}\\n${require("fs").readFileSync("file.txt")}`';

    await sandbox.run(report(out, cwdAndFile));

    expect(readFileSync(out, 'utf8')).toBe(`${realpathSync(sandbox.work)}\n${content}`);
  });

  it('installs the requested packages', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true'], { GTB_TERMUX_PACKAGES: 'jq nodejs' });

    expect(sandbox.log()).toContain('pkg install -y --no-install-recommends jq nodejs');
  });

  /*
   * With no mirror chosen, pkg picks one at random from every mirror Termux
   * lists, and some time out or answer 404.
   */
  it('chooses the default mirror', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true']);

    expect(readlinkSync(path.join(sandbox.prefix, 'etc', 'termux', 'chosen_mirrors')))
      .toBe(path.join(sandbox.prefix, 'etc', 'termux', 'mirrors', 'default'));
  });

  /*
   * A package rebuilt against a new library soname, but depending on that
   * library unversioned, installs beside the image's old copy and fails to
   * link.
   */
  it('upgrades the image\'s packages before the install', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true']);

    expect(sandbox.log().filter(line => line.startsWith('pkg ')).map(line => line.split(' ', 2)[1]))
      .toStrictEqual(['upgrade', 'install']);
  });

  /*
   * The script changes `chosen_mirrors` itself, and without an answer
   * preset dpkg stops to ask which copy to keep.
   */
  it('keeps locally changed config files through the upgrade', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true']);

    expect(sandbox.log()).toContain(
      'pkg upgrade -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold',
    );
  });

  /*
   * A mirror caught mid-update serves a package list that no longer matches
   * its index, and only a fresh upgrade, which updates the index first,
   * picks up the corrected one.
   */
  it('retries the upgrade along with the install', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true'], { PKG_FAILURES: '1' });

    expect(sandbox.log().filter(line => line.startsWith('pkg ')).map(line => line.split(' ', 2)[1]))
      .toStrictEqual(['upgrade', 'install', 'upgrade', 'install']);
  });

  it('gives up after four failed installs', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await expect(sandbox.run(['true'], { PKG_FAILURES: '4' })).rejects.toThrow('exited');
  });

  it('installs the global package from npm', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const spec = `pnpm@${faker.system.semver()}`;

    await sandbox.run(['true'], { GTB_GLOBAL_PACKAGE: spec });

    expect(sandbox.log()).toContain(`npm install -g ${spec}`);
  });

  it('installs nothing from npm without a global package', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true']);

    expect(sandbox.log().filter(line => line.startsWith('npm '))).toStrictEqual([]);
  });

  /*
   * turbo works out a task's inputs through git. Without a repository it
   * hashes every file, the node_modules each install rewrites among them.
   */
  it('commits the tree to a repository of its own', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const out = path.join(createTempDir(), 'out');
    const git = 'git status --porcelain && git rev-list --count HEAD';
    const status = `require("child_process").execSync(${JSON.stringify(git)})`;

    await sandbox.run(report(out, status));

    expect(readFileSync(out, 'utf8').trim()).toBe('1');
  });
});

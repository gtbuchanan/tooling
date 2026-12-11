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
import {
  type ContainerRunOptions,
  type OutputsPlan,
  containerScript,
  containerWorkDir,
  forwardedVariables,
  imageTag,
  planContainerRun,
  planPnpm,
  treeFiles,
} from '#src/toolchains/termux/container.js';
import { createTempDir } from '#test/helpers.js';

describe.concurrent(imageTag, () => {
  it.for([
    { architecture: 'aarch64', tag: 'aarch64' },
    { architecture: 'arm64', tag: 'aarch64' },
    { architecture: 'x86_64', tag: 'x86_64' },
    { architecture: 'amd64', tag: 'x86_64' },
  ])('runs $architecture daemons on the $tag image', ({ architecture, tag }, { expect }) => {
    expect(imageTag(architecture)).toBe(tag);
  });

  it('rejects an architecture termux-docker has no image for', ({ expect }) => {
    expect(() => imageTag('riscv64')).toThrow('riscv64');
  });
});

describe.concurrent(treeFiles, () => {
  it('splits the NUL-separated listing', ({ expect }) => {
    const files = ['a.ts', 'dir/with space.md'];

    expect(treeFiles(`${files.join('\0')}\0`, () => true)).toStrictEqual(files);
  });

  /*
   * `git ls-files -c` still lists a tracked file deleted from the working
   * tree, and tar fails on a path it cannot open.
   */
  it('drops files missing from the working tree', ({ expect }) => {
    const kept = 'kept.ts';

    expect(treeFiles(`${kept}\0gone.ts\0`, file => file === kept)).toStrictEqual([kept]);
  });
});

describe.concurrent(planPnpm, () => {
  it('pins the version the repository declares', ({ expect }) => {
    const version = faker.system.semver();

    expect(planPnpm({ name: 'pnpm', version })).toStrictEqual({ kind: 'pinned', version });
  });

  it('installs none when the repository declares no package manager', ({ expect }) => {
    expect(planPnpm(undefined)).toStrictEqual({ kind: 'absent' });
  });

  it('installs none for another package manager', ({ expect }) => {
    expect(planPnpm({ name: 'npm', version: faker.system.semver() }))
      .toStrictEqual({ kind: 'absent' });
  });

  it('rejects pnpm declared without a version', ({ expect }) => {
    expect(() => planPnpm({ name: 'pnpm' })).toThrow('version');
  });
});

describe.concurrent(forwardedVariables, () => {
  it('forwards CI', ({ expect }) => {
    expect(forwardedVariables({ CI: 'true' })).toStrictEqual(['CI']);
  });

  it('forwards every turbo setting', ({ expect }) => {
    const env = { TURBO_API: faker.internet.url(), TURBO_TOKEN: faker.string.alphanumeric(20) };

    expect(forwardedVariables(env)).toStrictEqual(['TURBO_API', 'TURBO_TOKEN']);
  });

  it('leaves out every other variable', ({ expect }) => {
    expect(forwardedVariables({ GITHUB_TOKEN: faker.string.alphanumeric(20), HOME: '/root' }))
      .toStrictEqual([]);
  });

  it('leaves out a variable with no value', ({ expect }) => {
    expect(forwardedVariables({ CI: undefined })).toStrictEqual([]);
  });
});

/**
 * The libraries an `LD_PRELOAD=` argument in `args` names.
 */
const preloaded = (args: readonly string[]): readonly string[] =>
  args.find(arg => arg.startsWith('LD_PRELOAD='))?.slice('LD_PRELOAD='.length).split(':') ?? [];

describe.concurrent(planContainerRun, () => {
  const command = ['pnpm', 'run', 'build:ci'];
  const base = {
    command,
    forward: [],
    outputs: { kind: 'none' },
    packages: ['nodejs'],
    pnpm: { kind: 'absent' },
    tag: 'aarch64',
  } satisfies ContainerRunOptions;

  it('runs the image for the daemon\'s architecture', ({ expect }) => {
    expect(planContainerRun({ ...base, tag: 'x86_64' }))
      .toContain('termux/termux-docker:x86_64');
  });

  it('passes the packages to install', ({ expect }) => {
    expect(planContainerRun({ ...base, packages: ['git', 'nodejs'] }))
      .toContain('GTB_TERMUX_PACKAGES=git nodejs');
  });

  it('passes the pinned pnpm version', ({ expect }) => {
    const version = faker.system.semver();

    expect(planContainerRun({ ...base, pnpm: { kind: 'pinned', version } }))
      .toContain(`GTB_PNPM_VERSION=${version}`);
  });

  /*
   * docker reads a bare `-e NAME` from its own environment, so a token never
   * appears on a command line, where /proc exposes it to the host.
   */
  it('passes forwarded variables by name alone', ({ expect }) => {
    const args = planContainerRun({ ...base, forward: ['TURBO_TOKEN'] });

    expect(args[args.indexOf('TURBO_TOKEN') - 1]).toBe('-e');
  });

  /*
   * caching-for-turbo serves the cache on the runner's localhost.
   */
  it('joins the host network to reach a turbo cache', ({ expect }) => {
    const args = planContainerRun({ ...base, forward: ['TURBO_API'] });

    expect(args[args.indexOf('--network') + 1]).toBe('host');
  });

  it('keeps a network of its own without a turbo cache', ({ expect }) => {
    expect(planContainerRun({ ...base, forward: ['CI'] })).not.toContain('--network');
  });

  it('removes the container when no outputs are wanted', ({ expect }) => {
    const args = planContainerRun(base);

    expect([args.includes('--rm'), args.includes('--name')]).toStrictEqual([true, false]);
  });

  /*
   * The host copies the outputs from the stopped container, so it has to
   * outlive the command, under a name the host knows.
   */
  it('keeps a named container to copy outputs from', ({ expect }) => {
    const name = `gtb-termux-${faker.string.alphanumeric(8)}`;
    const args = planContainerRun({ ...base, outputs: { kind: 'copy', name, paths: ['dist'] } });

    expect([args[args.indexOf('--name') + 1], args.includes('--rm')]).toStrictEqual([name, false]);
  });

  it('passes the outputs to copy', ({ expect }) => {
    const paths = ['dist', 'packages/*/dist'];
    const outputs: OutputsPlan = { kind: 'copy', name: 'gtb-termux', paths };

    expect(planContainerRun({ ...base, outputs }))
      .toContain('GTB_TERMUX_OUTPUTS=dist packages/*/dist');
  });

  it('passes no pnpm version when none is pinned', ({ expect }) => {
    expect(planContainerRun(base).filter(arg => arg.startsWith('GTB_PNPM_VERSION')))
      .toStrictEqual([]);
  });

  /*
   * Started as root, the entrypoint drops to `system` through `env -i`, which
   * discards every `-e` variable. Started as `system`, it runs the command
   * directly.
   */
  it('starts as the system user', ({ expect }) => {
    const args = planContainerRun(base);

    expect(args[args.indexOf('--user') + 1]).toBe('system');
  });

  /*
   * termux-exec hooks execve inside each process, so it has to be loaded from
   * the first one for `#!/usr/bin/env` shebangs to resolve.
   */
  it('arms termux-exec from the first process', ({ expect }) => {
    expect(preloaded(planContainerRun(base)))
      .toContain('/data/data/com.termux/files/usr/lib/libtermux-exec.so');
  });

  /*
   * unrs-resolver's android-arm64 binding, which eslint-plugin-import-x
   * loads, needs __emutls_get_address. Bionic's libc doesn't export it, and
   * libc++_shared does.
   */
  it('preloads libc++ for native bindings that need it', ({ expect }) => {
    expect(preloaded(planContainerRun(base)))
      .toContain('/data/data/com.termux/files/usr/lib/libc++_shared.so');
  });

  it('keeps stdin open for the streamed tree', ({ expect }) => {
    expect(planContainerRun(base)).toContain('-i');
  });

  it('runs the command in the work directory', ({ expect }) => {
    expect(planContainerRun(base).slice(-command.length - 1))
      .toStrictEqual([containerWorkDir, ...command]);
  });
});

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
   * A mirror caught mid-update serves a package list that no longer matches
   * its index, and only a fresh update picks up the corrected one.
   */
  it('retries the update along with the install', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true'], { PKG_FAILURES: '1' });

    expect(sandbox.log().filter(line => line.startsWith('pkg ')).map(line => line.split(' ', 2)[1]))
      .toStrictEqual(['update', 'install', 'update', 'install']);
  });

  it('gives up after four failed installs', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await expect(sandbox.run(['true'], { PKG_FAILURES: '4' })).rejects.toThrow('exited');
  });

  it('installs pnpm at the pinned version', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const version = faker.system.semver();

    await sandbox.run(['true'], { GTB_PNPM_VERSION: version });

    expect(sandbox.log()).toContain(`npm install -g pnpm@${version}`);
  });

  it('installs no pnpm when none is pinned', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await sandbox.run(['true']);

    expect(sandbox.log().filter(line => line.startsWith('npm '))).toStrictEqual([]);
  });

  it('copies the requested outputs beside the tree', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const content = faker.lorem.sentence();
    const write = `mkdir -p dist/coverage && printf %s '${content}' > dist/coverage/lcov.info`;

    await sandbox.run(['sh', '-c', write], { GTB_TERMUX_OUTPUTS: 'dist/coverage' });

    const copied = path.join(`${sandbox.work}-outputs`, 'dist', 'coverage', 'lcov.info');

    expect(readFileSync(copied, 'utf8')).toBe(content);
  });

  it('expands globs in the outputs', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const write = 'mkdir -p packages/a/dist && touch packages/a/dist/out.txt';

    await sandbox.run(['sh', '-c', write], { GTB_TERMUX_OUTPUTS: 'packages/*/dist' });

    expect(existsSync(path.join(`${sandbox.work}-outputs`, 'packages', 'a', 'dist', 'out.txt')))
      .toBe(true);
  });

  it('skips an output the command did not write', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await expect(sandbox.run(['true'], { GTB_TERMUX_OUTPUTS: 'dist/missing' })).resolves
      .toBeUndefined();
  });

  /*
   * A failed test run's results are the ones worth reading.
   */
  it('copies the outputs of a failed command', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());
    const write = 'mkdir -p dist && touch dist/results.xml && exit 3';

    await expect(sandbox.run(['sh', '-c', write], { GTB_TERMUX_OUTPUTS: 'dist' }))
      .rejects.toMatchObject({ exitCode: 3 });

    expect(existsSync(path.join(`${sandbox.work}-outputs`, 'dist', 'results.xml'))).toBe(true);
  });

  /*
   * The host copies the directory out after every run, and a missing one
   * would fail that copy and hide why the run failed.
   */
  it('leaves an outputs directory when provisioning fails', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await expect(sandbox.run(['true'], { PKG_FAILURES: '4' }))
      .rejects.toMatchObject({ exitCode: 1 });

    expect(existsSync(`${sandbox.work}-outputs`)).toBe(true);
  });

  it('exits with the command\'s code after copying', async ({ expect }) => {
    const sandbox = scriptSandbox(faker.lorem.word());

    await expect(sandbox.run(['sh', '-c', 'exit 3'], { GTB_TERMUX_OUTPUTS: 'dist' }))
      .rejects.toMatchObject({ exitCode: 3 });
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

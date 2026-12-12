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
  type PackageManagerSetup,
  containerScript,
  containerWorkDir,
  forwardedVariables,
  imageTag,
  planContainerRun,
  planPackageManager,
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

describe.concurrent(planPackageManager, () => {
  /*
   * From npm rather than Termux's pnpm package, because
   * @gtbuchanan/pnpm-termux-shim runs the copy under $PREFIX/lib/node_modules.
   */
  it('installs the pnpm the repository pins from npm', ({ expect }) => {
    const version = faker.system.semver();

    expect(planPackageManager({ name: 'pnpm', version }))
      .toStrictEqual({ kind: 'global', spec: `pnpm@${version}` });
  });

  it('uses the npm Node.js ships with for an npm repository', ({ expect }) => {
    expect(planPackageManager({ name: 'npm', version: faker.system.semver() }))
      .toStrictEqual({ kind: 'bundled' });
  });

  it('uses npm when the repository declares no package manager', ({ expect }) => {
    expect(planPackageManager(undefined)).toStrictEqual({ kind: 'bundled' });
  });

  it('rejects pnpm declared without a version', ({ expect }) => {
    expect(() => planPackageManager({ name: 'pnpm' })).toThrow('version');
  });

  it('installs the yarn 1.x the repository pins from npm', ({ expect }) => {
    expect(planPackageManager({ name: 'yarn', version: '1.22.22' }))
      .toStrictEqual({ kind: 'global', spec: 'yarn@1.22.22' });
  });

  /*
   * npm's yarn package stops at the 1.x line; later majors publish there.
   */
  it('installs a later yarn from its own npm package', ({ expect }) => {
    expect(planPackageManager({ name: 'yarn', version: '4.19.0' }))
      .toStrictEqual({ kind: 'global', spec: '@yarnpkg/cli-dist@4.19.0' });
  });

  it('rejects yarn declared without a version', ({ expect }) => {
    expect(() => planPackageManager({ name: 'yarn' })).toThrow('version');
  });

  /*
   * bun publishes no build that runs on bionic, and Termux packages its own,
   * one version at a time.
   */
  it('installs bun from Termux', ({ expect }) => {
    expect(planPackageManager({ name: 'bun', version: faker.system.semver() }))
      .toStrictEqual({ kind: 'termux', package: 'bun' });
  });

  it('rejects a package manager it cannot provision', ({ expect }) => {
    expect(() => planPackageManager({ name: 'deno', version: faker.system.semver() }))
      .toThrow('deno');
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
    packageManager: { kind: 'bundled' },
    packages: ['nodejs'],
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

  it('passes the package manager to install from npm', ({ expect }) => {
    const spec = `pnpm@${faker.system.semver()}`;

    expect(planContainerRun({ ...base, packageManager: { kind: 'global', spec } }))
      .toContain(`GTB_GLOBAL_PACKAGE=${spec}`);
  });

  it('installs a package manager Termux packages with the other packages', ({ expect }) => {
    const packageManager: PackageManagerSetup = { kind: 'termux', package: 'bun' };

    expect(planContainerRun({ ...base, packageManager, packages: ['nodejs'] }))
      .toContain('GTB_TERMUX_PACKAGES=nodejs bun');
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

  it('passes none for a package manager Node.js ships with', ({ expect }) => {
    expect(planContainerRun(base).filter(arg => arg.startsWith('GTB_GLOBAL_PACKAGE')))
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

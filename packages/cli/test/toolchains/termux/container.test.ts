import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { containerWorkDir } from '#src/toolchains/termux/container-script.js';
import {
  type ContainerRunOptions,
  type DeclaredPackageManager,
  type OutputsPlan,
  type PackageManagerSetup,
  forwardedVariables,
  imageTag,
  planContainerRun,
  planPackageManager,
  planPackages,
  treeFiles,
} from '#src/toolchains/termux/container.js';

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

describe.concurrent(planPackages, () => {
  const none = { cargo: false, extra: [], tag: 'aarch64' };

  it('installs the base packages', ({ expect }) => {
    expect(planPackages(none)).toStrictEqual(['git', 'jq', 'mise', 'nodejs', 'npm']);
  });

  /*
   * rust depends on its standard library at any version, so a stale one
   * survives the install unless it is named.
   */
  it.for([
    { std: 'rust-std-aarch64-linux-android', tag: 'aarch64' },
    { std: 'rust-std-x86-64-linux-android', tag: 'x86_64' },
  ])('installs rust and $std for a Cargo workspace on $tag', ({ std, tag }, { expect }) => {
    expect(planPackages({ ...none, cargo: true, tag }))
      .toEqual(expect.arrayContaining(['rust', std]));
  });

  it('installs the extra packages asked for', ({ expect }) => {
    expect(planPackages({ ...none, extra: ['chezmoi'] })).toContain('chezmoi');
  });

  it('names a package once', ({ expect }) => {
    expect(planPackages({ ...none, extra: ['git'] }).filter(name => name === 'git'))
      .toStrictEqual(['git']);
  });
});

describe.concurrent(planPackageManager, () => {
  /*
   * From npm rather than Termux's pnpm package, because
   * @gtbuchanan/pnpm-termux-shim runs the copy under $PREFIX/lib/node_modules.
   */
  it('installs the pnpm the repository pins from npm', ({ expect }) => {
    const version = faker.system.semver();

    expect(planPackageManager({ agent: 'pnpm', name: 'pnpm', version }))
      .toStrictEqual({ kind: 'global', spec: `pnpm@${version}` });
  });

  it('uses the npm Node.js ships with for an npm repository', ({ expect }) => {
    expect(planPackageManager({ agent: 'npm', name: 'npm', version: faker.system.semver() }))
      .toStrictEqual({ kind: 'bundled' });
  });

  it('uses npm when the repository declares no package manager', ({ expect }) => {
    expect(planPackageManager(undefined)).toStrictEqual({ kind: 'bundled' });
  });

  it('rejects pnpm declared without a version', ({ expect }) => {
    expect(() => planPackageManager({ agent: 'pnpm', name: 'pnpm' })).toThrow('version');
  });

  it('installs the yarn 1.x the repository pins from npm', ({ expect }) => {
    expect(planPackageManager({ agent: 'yarn', name: 'yarn', version: '1.22.22' }))
      .toStrictEqual({ kind: 'global', spec: 'yarn@1.22.22' });
  });

  /*
   * npm's yarn package stops at the 1.x line; later majors publish there.
   */
  it('installs a later yarn from its own npm package', ({ expect }) => {
    expect(planPackageManager({ agent: 'yarn@berry', name: 'yarn', version: '4.19.0' }))
      .toStrictEqual({ kind: 'global', spec: '@yarnpkg/cli-dist@4.19.0' });
  });

  it('rejects yarn declared without a version', ({ expect }) => {
    expect(() => planPackageManager({ agent: 'yarn', name: 'yarn' })).toThrow('version');
  });

  /*
   * bun publishes no build that runs on bionic, and Termux packages its own,
   * one version at a time.
   */
  it('installs bun from Termux', ({ expect }) => {
    expect(planPackageManager({ agent: 'bun', name: 'bun', version: faker.system.semver() }))
      .toStrictEqual({ kind: 'termux', package: 'bun' });
  });

  it('rejects a package manager it cannot provision', ({ expect }) => {
    const deno: DeclaredPackageManager = {
      agent: 'deno',
      name: 'deno',
      version: faker.system.semver(),
    };

    expect(() => planPackageManager(deno)).toThrow('deno');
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
    install: [],
    setup: { kind: 'none' },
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

  it('passes the setup script', ({ expect }) => {
    const script = `scripts/${faker.system.fileName({ extensionCount: 0 })}.sh`;

    expect(planContainerRun({ ...base, setup: { kind: 'script', path: script } }))
      .toContain(`GTB_TERMUX_SETUP=${script}`);
  });

  it('passes the install command', ({ expect }) => {
    expect(planContainerRun({ ...base, install: ['npm', 'ci'] }))
      .toContain('GTB_TERMUX_INSTALL=npm ci');
  });

  it('passes no install command when none is planned', ({ expect }) => {
    expect(planContainerRun(base).filter(arg => arg.startsWith('GTB_TERMUX_INSTALL')))
      .toStrictEqual([]);
  });

  it('passes no setup script when none is given', ({ expect }) => {
    expect(planContainerRun(base).filter(arg => arg.startsWith('GTB_TERMUX_SETUP')))
      .toStrictEqual([]);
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

  // mise's node has no Android build; Termux's from pkg serves the npm backend
  it('disables mise\'s node', ({ expect }) => {
    expect(planContainerRun(base)).toContain('MISE_DISABLE_TOOLS=node');
  });

  // The install of a mise-pinned gtb reads the copied tree's config before the task runs
  it('trusts the copied tree\'s mise config', ({ expect }) => {
    expect(planContainerRun(base)).toContain(`MISE_TRUSTED_CONFIG_PATHS=${containerWorkDir}`);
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

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { CommandFailedError, type PipeEnd, type PipeOptions } from '#src/core/process.js';
import {
  type TermuxExecDeps,
  detectDeclared,
  executeTermuxExec,
  parseExecArgs,
} from '#src/toolchains/termux/commands/exec.js';
import { containerOutputsDir } from '#src/toolchains/termux/container-script.js';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';
import { createTempDir } from '#test/helpers.js';

interface PipeCall {
  readonly consumer: PipeEnd;
  readonly options: PipeOptions;
  readonly producer: PipeEnd;
}

interface StubOptions {
  readonly architecture?: string;
  /**
   * Whether the repository root holds a Cargo.toml. Every other file exists
   * unless listed in `missing`.
   */
  readonly cargo?: boolean;
  readonly containerName?: string;
  readonly declared?: DeclaredPackageManager;
  readonly env?: NodeJS.ProcessEnv;
  readonly files?: readonly string[];
  readonly missing?: readonly string[];
  /**
   * What the pipe rejects with; it resolves when omitted.
   */
  readonly pipeError?: Error;
  readonly root?: string;
}

interface StubDeps {
  readonly deps: TermuxExecDeps;
  readonly pipeCalls: readonly PipeCall[];
  /**
   * Each `run`, as the command followed by its arguments.
   */
  readonly runCalls: readonly (readonly string[])[];
}

/**
 * Answers `docker info`, `git rev-parse` and `git ls-files` from the options,
 * and records each pipe and run.
 */
const stubDeps = (options: StubOptions = {}): StubDeps => {
  const root = options.root ?? path.join(path.sep, 'repo');
  const missing = new Set((options.missing ?? []).map(file => path.join(root, file)));
  const pipeCalls: PipeCall[] = [];
  const runCalls: (readonly string[])[] = [];
  const answer = (command: string, args: readonly string[]): string => {
    if (command === 'docker') return options.architecture ?? 'aarch64';
    if (args.includes('rev-parse')) return root;
    return (options.files ?? []).map(file => `${file}\0`).join('');
  };

  return {
    deps: {
      capture: (command, args) => Promise.resolve(answer(command, args)),
      containerName: () => options.containerName ?? 'gtb-termux-test',
      detect: dir => Promise.resolve(dir === root ? options.declared : undefined),
      env: options.env ?? {},
      exists: file => (file === path.join(root, 'Cargo.toml')
        ? options.cargo === true
        : !missing.has(file)),
      pipe: (producer, consumer, pipeOptions) => {
        pipeCalls.push({ consumer, options: pipeOptions, producer });
        return options.pipeError === undefined
          ? Promise.resolve()
          : Promise.reject(options.pipeError);
      },
      run: (command, runOptions) => {
        runCalls.push([command, ...(runOptions?.args ?? [])]);
        return Promise.resolve();
      },
    },
    pipeCalls,
    runCalls,
  };
};

/**
 * A repository directory whose package.json pins pnpm at `version`.
 */
const declaring = (version: string): string => {
  const dir = createTempDir();
  const manifest = { packageManager: `pnpm@${version}` };
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));

  return dir;
};

describe.concurrent(detectDeclared, () => {
  it('reads the version the repository pins', async ({ expect }) => {
    const version = faker.system.semver();

    await expect(detectDeclared(declaring(version)))
      .resolves.toMatchObject({ name: 'pnpm', version });
  });

  /*
   * A checkout nested in another project must not take that project's
   * package manager.
   */
  it('looks no further up than the repository root', async ({ expect }) => {
    const nested = path.join(declaring(faker.system.semver()), 'nested');
    mkdirSync(nested);

    await expect(detectDeclared(nested)).resolves.toBeUndefined();
  });
});

describe.concurrent(parseExecArgs, () => {
  it('takes the command after --', ({ expect }) => {
    expect(parseExecArgs(['--', 'pnpm', '--version']))
      .toHaveProperty('command', ['pnpm', '--version']);
  });

  it('takes a command given without --', ({ expect }) => {
    expect(parseExecArgs(['pnpm', 'test'])).toHaveProperty('command', ['pnpm', 'test']);
  });

  it('rejects an empty command', ({ expect }) => {
    expect(() => parseExecArgs(['--'])).toThrow('command');
  });

  it('collects every --output', ({ expect }) => {
    const outputs = ['dist/coverage', 'packages/*/dist/coverage'];

    const args = ['--output', outputs[0] ?? '', '--output', outputs[1] ?? '', '--', 'true'];

    expect(parseExecArgs(args))
      .toHaveProperty('outputs', outputs);
  });

  it('rejects --output without a path', ({ expect }) => {
    expect(() => parseExecArgs(['--output', '--', 'true'])).toThrow('--output');
  });

  it('rejects a flag it does not know', ({ expect }) => {
    expect(() => parseExecArgs(['--verbose', '--', 'true'])).toThrow('--verbose');
  });

  /*
   * Without `--`, nothing marks where gtb's flags end and the command begins.
   */
  it('collects every --package', ({ expect }) => {
    expect(parseExecArgs(['--package', 'chezmoi', '--package', 'jq', '--', 'true']))
      .toHaveProperty('packages', ['chezmoi', 'jq']);
  });

  it('takes the --setup script', ({ expect }) => {
    expect(parseExecArgs(['--setup', 'scripts/setup.sh', '--', 'true']))
      .toHaveProperty('setup', { kind: 'script', path: 'scripts/setup.sh' });
  });

  it('has no setup script without --setup', ({ expect }) => {
    expect(parseExecArgs(['--', 'true'])).toHaveProperty('setup', { kind: 'none' });
  });

  it('installs dependencies only when told --install', ({ expect }) => {
    expect([
      parseExecArgs(['--', 'true']).shouldInstall,
      parseExecArgs(['--install', '--', 'true']).shouldInstall,
    ]).toStrictEqual([false, true]);
  });

  /*
   * As most CLIs take a repeated single-valued flag, so a caller can append an
   * override to a stock command line.
   */
  it('takes the last of a repeated --setup', ({ expect }) => {
    expect(parseExecArgs(['--setup', 'a.sh', '--setup', 'b.sh', '--', 'true']))
      .toHaveProperty('setup', { kind: 'script', path: 'b.sh' });
  });

  it('takes a command between its own flags without --', ({ expect }) => {
    expect(parseExecArgs(['--output', 'dist', 'pnpm', 'test']))
      .toHaveProperty('command', ['pnpm', 'test']);
  });

  /*
   * Before `--`, a command's own flag reads as gtb's, and gtb knows no such
   * flag.
   */
  it('rejects a command\'s own flag without --', ({ expect }) => {
    expect(() => parseExecArgs(['pnpm', 'test', '--watch'])).toThrow('--watch');
  });
});

describe.concurrent(executeTermuxExec, () => {
  it('streams the listed files to tar', async ({ expect }) => {
    const files = [faker.system.fileName(), faker.system.fileName()];
    const stub = stubDeps({ files });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.options.input).toBe(files.join('\0'));
  });

  it('leaves out files deleted from the working tree', async ({ expect }) => {
    const kept = faker.system.fileName();
    const gone = `${faker.system.fileName()}.gone`;
    const stub = stubDeps({ files: [kept, gone], missing: [gone] });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.options.input).toBe(kept);
  });

  /*
   * git lists paths relative to the repository root, so tar has to resolve
   * them from there wherever gtb was started.
   */
  it('archives from the repository root', async ({ expect }) => {
    const root = path.join(path.sep, faker.system.directoryPath(), 'repo');
    const stub = stubDeps({ root });

    await executeTermuxExec(['--', 'true'], stub.deps);

    const args = stub.pipeCalls[0]?.producer.args ?? [];

    expect(args[args.indexOf('-C') + 1]).toBe(root);
  });

  it('runs the image for the daemon\'s architecture', async ({ expect }) => {
    const stub = stubDeps({ architecture: 'x86_64' });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain('termux/termux-docker:x86_64');
  });

  it('forwards the host\'s turbo cache settings', async ({ expect }) => {
    const stub = stubDeps({ env: { TURBO_API: faker.internet.url() } });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain('TURBO_API');
  });

  it('installs the base packages', async ({ expect }) => {
    const stub = stubDeps();

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args)
      .toContain('GTB_TERMUX_PACKAGES=git jq mise nodejs npm');
  });

  it('installs rust for a Cargo workspace', async ({ expect }) => {
    const stub = stubDeps({ cargo: true });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args.find(arg => arg.startsWith('GTB_TERMUX_PACKAGES=')))
      .toMatch(/ rust /v);
  });

  it('installs the extra packages asked for', async ({ expect }) => {
    const stub = stubDeps();

    await executeTermuxExec(['--package', 'chezmoi', '--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args.find(arg => arg.startsWith('GTB_TERMUX_PACKAGES=')))
      .toMatch(/ chezmoi$/v);
  });

  it('passes the setup script to the container', async ({ expect }) => {
    const stub = stubDeps({ files: ['scripts/setup.sh'] });

    await executeTermuxExec(['--setup', 'scripts/setup.sh', '--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain('GTB_TERMUX_SETUP=scripts/setup.sh');
  });

  it('rejects a setup script outside the repository', async ({ expect }) => {
    await expect(executeTermuxExec(['--setup', '../setup.sh', '--', 'true'], stubDeps().deps))
      .rejects.toThrow('../setup.sh');
  });

  it('rejects a setup script that does not exist', async ({ expect }) => {
    const stub = stubDeps({ files: ['setup.sh'], missing: ['setup.sh'] });

    await expect(executeTermuxExec(['--setup', 'setup.sh', '--', 'true'], stub.deps))
      .rejects.toThrow('setup.sh');
  });

  /*
   * Only the listed files reach the container, so an ignored script would be
   * missing there.
   */
  it('rejects a setup script git ignores', async ({ expect }) => {
    const stub = stubDeps({ files: ['other.sh'] });

    await expect(executeTermuxExec(['--setup', 'setup.sh', '--', 'true'], stub.deps))
      .rejects.toThrow('setup.sh');
  });

  it('installs with the repository\'s package manager when told --install', async ({ expect }) => {
    const stub = stubDeps({ declared: { agent: 'pnpm', name: 'pnpm', version: '12.0.0' } });

    await executeTermuxExec(['--install', '--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args)
      .toContain('GTB_TERMUX_INSTALL=pnpm i --frozen-lockfile');
  });

  it('installs the pnpm the repository pins', async ({ expect }) => {
    const version = faker.system.semver();
    const stub = stubDeps({ declared: { agent: 'pnpm', name: 'pnpm', version } });

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain(`GTB_GLOBAL_PACKAGE=pnpm@${version}`);
  });

  it('exits 0 when the command succeeds', async ({ expect }) => {
    await expect(executeTermuxExec(['--', 'true'], stubDeps().deps)).resolves.toBe(0);
  });

  it('exits with the code of the command run in the container', async ({ expect }) => {
    const exitCode = faker.number.int({ max: 125, min: 1 });
    const stub = stubDeps({ pipeError: new CommandFailedError('docker', exitCode) });

    await expect(executeTermuxExec(['--', 'false'], stub.deps)).resolves.toBe(exitCode);
  });

  it('rejects when the tree cannot be archived', async ({ expect }) => {
    const pipeError = new CommandFailedError('tar', 2);
    const stub = stubDeps({ pipeError });

    await expect(executeTermuxExec(['--', 'true'], stub.deps)).rejects.toBe(pipeError);
  });

  it('copies the outputs into the repository root', async ({ expect }) => {
    const root = path.join(path.sep, faker.system.directoryPath(), 'repo');
    const containerName = `gtb-termux-${faker.string.alphanumeric(8)}`;
    const stub = stubDeps({ containerName, root });

    await executeTermuxExec(['--output', 'dist', '--', 'true'], stub.deps);

    expect(stub.runCalls)
      .toContainEqual(['docker', 'cp', `${containerName}:${containerOutputsDir}/.`, root]);
  });

  it('removes the container once the outputs are copied', async ({ expect }) => {
    const containerName = `gtb-termux-${faker.string.alphanumeric(8)}`;
    const stub = stubDeps({ containerName });

    await executeTermuxExec(['--output', 'dist', '--', 'true'], stub.deps);

    expect(stub.runCalls.at(-1)).toStrictEqual(['docker', 'rm', '--force', containerName]);
  });

  it('copies the outputs of a failed command', async ({ expect }) => {
    const stub = stubDeps({ pipeError: new CommandFailedError('docker', 3) });

    await executeTermuxExec(['--output', 'dist', '--', 'false'], stub.deps);

    expect(stub.runCalls.map(call => call[1])).toStrictEqual(['cp', 'rm']);
  });

  it('removes the container when the tree cannot be archived', async ({ expect }) => {
    const stub = stubDeps({ pipeError: new CommandFailedError('tar', 2) });

    await expect(executeTermuxExec(['--output', 'dist', '--', 'true'], stub.deps))
      .rejects.toThrow('tar');

    expect(stub.runCalls.map(call => call[1])).toStrictEqual(['rm']);
  });

  it('leaves removing the container to docker without outputs', async ({ expect }) => {
    const stub = stubDeps();

    await executeTermuxExec(['--', 'true'], stub.deps);

    expect(stub.runCalls).toStrictEqual([]);
  });

  it('passes the command to the container', async ({ expect }) => {
    const command = ['pnpm', 'run', faker.word.noun()];
    const stub = stubDeps();

    await executeTermuxExec(['--', ...command], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args.slice(-command.length)).toStrictEqual(command);
  });
});

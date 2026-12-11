import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { CommandFailedError, type PipeEnd, type PipeOptions } from '#src/core/process.js';
import {
  type TermuxRunDeps,
  containerExitCode,
  executeTermuxRun,
  resolveCommand,
} from '#src/toolchains/termux/commands/termux.js';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';

interface PipeCall {
  readonly consumer: PipeEnd;
  readonly options: PipeOptions;
  readonly producer: PipeEnd;
}

interface StubOptions {
  readonly architecture?: string;
  readonly declared?: DeclaredPackageManager;
  readonly files?: readonly string[];
  readonly missing?: readonly string[];
  readonly root?: string;
}

interface StubDeps {
  readonly deps: TermuxRunDeps;
  readonly pipeCalls: readonly PipeCall[];
}

/**
 * Answers `docker info`, `git rev-parse` and `git ls-files` from the options,
 * and records each pipe.
 */
const stubDeps = (options: StubOptions = {}): StubDeps => {
  const root = options.root ?? path.join(path.sep, 'repo');
  const missing = new Set((options.missing ?? []).map(file => path.join(root, file)));
  const pipeCalls: PipeCall[] = [];
  const answer = (command: string, args: readonly string[]): string => {
    if (command === 'docker') return options.architecture ?? 'aarch64';
    if (args.includes('rev-parse')) return root;
    return (options.files ?? []).map(file => `${file}\0`).join('');
  };

  return {
    deps: {
      capture: (command, args) => Promise.resolve(answer(command, args)),
      detect: dir => Promise.resolve(dir === root ? options.declared : undefined),
      exists: file => !missing.has(file),
      pipe: (producer, consumer, pipeOptions) => {
        pipeCalls.push({ consumer, options: pipeOptions, producer });
        return Promise.resolve();
      },
    },
    pipeCalls,
  };
};

describe.concurrent(containerExitCode, () => {
  it('passes on the code of a failed container command', ({ expect }) => {
    expect(containerExitCode(new CommandFailedError('docker', 7))).toBe(7);
  });

  it('has no code for a failed tar', ({ expect }) => {
    expect(containerExitCode(new CommandFailedError('tar', 2))).toBeUndefined();
  });

  it('has no code for an error that is not a command failure', ({ expect }) => {
    expect(containerExitCode(new Error('docker'))).toBeUndefined();
  });
});

describe.concurrent(resolveCommand, () => {
  it('drops a leading --', ({ expect }) => {
    expect(resolveCommand(['--', 'pnpm', '--version'])).toStrictEqual(['pnpm', '--version']);
  });

  it('keeps a command given without --', ({ expect }) => {
    expect(resolveCommand(['pnpm', 'test'])).toStrictEqual(['pnpm', 'test']);
  });

  it('rejects an empty command', ({ expect }) => {
    expect(() => resolveCommand(['--'])).toThrow('command');
  });
});

describe.concurrent(executeTermuxRun, () => {
  it('streams the listed files to tar', async ({ expect }) => {
    const files = [faker.system.fileName(), faker.system.fileName()];
    const stub = stubDeps({ files });

    await executeTermuxRun(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.options.input).toBe(files.join('\0'));
  });

  it('leaves out files deleted from the working tree', async ({ expect }) => {
    const kept = faker.system.fileName();
    const gone = `${faker.system.fileName()}.gone`;
    const stub = stubDeps({ files: [kept, gone], missing: [gone] });

    await executeTermuxRun(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.options.input).toBe(kept);
  });

  /*
   * git lists paths relative to the repository root, so tar has to resolve
   * them from there wherever gtb was started.
   */
  it('archives from the repository root', async ({ expect }) => {
    const root = path.join(path.sep, faker.system.directoryPath(), 'repo');
    const stub = stubDeps({ root });

    await executeTermuxRun(['--', 'true'], stub.deps);

    const args = stub.pipeCalls[0]?.producer.args ?? [];

    expect(args[args.indexOf('-C') + 1]).toBe(root);
  });

  it('runs the image for the daemon\'s architecture', async ({ expect }) => {
    const stub = stubDeps({ architecture: 'x86_64' });

    await executeTermuxRun(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain('termux/termux-docker:x86_64');
  });

  it('installs the base packages', async ({ expect }) => {
    const stub = stubDeps();

    await executeTermuxRun(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args)
      .toContain('GTB_TERMUX_PACKAGES=git jq mise nodejs npm');
  });

  it('installs the pnpm the repository pins', async ({ expect }) => {
    const version = faker.system.semver();
    const stub = stubDeps({ declared: { name: 'pnpm', version } });

    await executeTermuxRun(['--', 'true'], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args).toContain(`GTB_PNPM_VERSION=${version}`);
  });

  it('passes the command to the container', async ({ expect }) => {
    const command = ['pnpm', 'run', faker.word.noun()];
    const stub = stubDeps();

    await executeTermuxRun(['--', ...command], stub.deps);

    expect(stub.pipeCalls[0]?.consumer.args.slice(-command.length)).toStrictEqual(command);
  });
});

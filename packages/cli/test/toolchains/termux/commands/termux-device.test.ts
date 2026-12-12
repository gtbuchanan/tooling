import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { CommandFailedError } from '#src/core/process.js';
import { executeTermuxExec } from '#src/toolchains/termux/commands/exec.js';
import type { DeclaredPackageManager } from '#src/toolchains/termux/container.js';
import { nativeScript } from '#src/toolchains/termux/native.js';
import { type StubOptions, stubDeps } from '#test/toolchains/termux/commands/stub-deps.js';

describe.concurrent('executeTermuxExec on a Termux device', () => {
  const device: StubOptions = { platform: 'android' };

  it('runs the command in the checkout', async ({ expect }) => {
    const root = path.join(path.sep, faker.system.directoryPath(), 'repo');
    const stub = stubDeps({ ...device, root });

    await executeTermuxExec(['--', 'pnpm', 'test'], stub.deps);

    expect([stub.runCalls[0]?.slice(-2), stub.runCwds[0], stub.pipeCalls.length])
      .toStrictEqual([['pnpm', 'test'], root, 0]);
  });

  it('sources the setup script before the command', async ({ expect }) => {
    const stub = stubDeps({ ...device, files: ['setup.sh'] });

    await executeTermuxExec(['--setup', 'setup.sh', '--', 'true'], stub.deps);

    expect(stub.runCalls[0])
      .toStrictEqual(['sh', '-c', nativeScript, 'gtb-termux', 'setup.sh', '', 'true']);
  });

  it('installs with the repository\'s package manager when told --install', async ({ expect }) => {
    const declared: DeclaredPackageManager = { agent: 'pnpm', name: 'pnpm', version: '12.0.0' };
    const stub = stubDeps({ ...device, declared });

    await executeTermuxExec(['--install', '--', 'true'], stub.deps);

    expect(stub.runCalls[0]?.at(-2)).toBe('pnpm i --frozen-lockfile');
  });

  it('exits with the command\'s code', async ({ expect }) => {
    const stub = stubDeps({ ...device, runError: new CommandFailedError('sh', 4) });

    await expect(executeTermuxExec(['--', 'false'], stub.deps)).resolves.toBe(4);
  });

  /*
   * A test command should not install software on a phone, so it names the
   * install for the person running it.
   */
  it('fails with the install for missing commands', async ({ expect }) => {
    const stub = stubDeps({ ...device, cargo: true, missingCommands: ['cargo', 'node'] });

    await expect(executeTermuxExec(['--', 'true'], stub.deps))
      .rejects.toThrow('pkg install nodejs rust');
  });

  /*
   * Several packages provide node, so whichever is installed will do.
   */
  it('accepts a command whatever package provides it', async ({ expect }) => {
    const stub = stubDeps({ ...device, uninstalled: ['nodejs'] });

    await expect(executeTermuxExec(['--', 'true'], stub.deps)).resolves.toBe(0);
  });

  it('fails with the install for a missing extra package', async ({ expect }) => {
    const stub = stubDeps({ ...device, uninstalled: ['chezmoi'] });

    await expect(executeTermuxExec(['--package', 'chezmoi', '--', 'true'], stub.deps))
      .rejects.toThrow('pkg install chezmoi');
  });

  it('runs in a container when told --docker', async ({ expect }) => {
    const stub = stubDeps(device);

    await executeTermuxExec(['--docker', '--', 'true'], stub.deps);

    expect(stub.pipeCalls).toHaveLength(1);
  });
});

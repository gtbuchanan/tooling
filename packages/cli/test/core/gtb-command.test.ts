import type { Agent } from 'package-manager-detector';
import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import { cliOnPath } from '#test/helpers.js';

const dependency = (packageManager: Agent | undefined): CliSource =>
  ({ kind: 'dependency', packageManager });

interface ManagerCase {
  readonly expected: readonly string[];
  readonly packageManager: Agent;
}

const managerCases: readonly ManagerCase[] = [
  { expected: ['npx', 'gtb'], packageManager: 'npm' },
  { expected: ['pnpm', 'exec', 'gtb'], packageManager: 'pnpm' },
  { expected: ['yarn', 'exec', 'gtb'], packageManager: 'yarn@berry' },
  { expected: ['bun', 'x', 'gtb'], packageManager: 'bun' },
];

describe.concurrent(gtbCommand, () => {
  it.for(managerCases)(
    'runs the installed CLI through $packageManager',
    ({ expected, packageManager }, { expect }) => {
      expect(gtbCommand(dependency(packageManager))).toStrictEqual(expected);
    },
  );

  // Nothing found a package manager to run it through, so it has to be on PATH
  it('runs a bare gtb where no package manager was detected', ({ expect }) => {
    expect(gtbCommand(dependency(undefined))).toStrictEqual(['gtb']);
  });

  it('runs the vendored CLI\'s gtb script through the package manager', ({ expect }) => {
    const cli: CliSource = { dir: '/fake/cli', kind: 'workspace', packageManager: 'npm' };

    expect(gtbCommand(cli)).toStrictEqual(['npm', 'run', 'gtb']);
  });

  it('runs a bare gtb from PATH for an hk-only adopter', ({ expect }) => {
    expect(gtbCommand(cliOnPath)).toStrictEqual(['gtb']);
  });
});

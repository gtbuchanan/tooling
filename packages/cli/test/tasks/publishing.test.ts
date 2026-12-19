import * as build from '@gtbuchanan/test-utils/builders';
import { defineCommand } from 'citty';
import { describe, it } from 'vitest';
import type { CliSource } from '#src/core/discovery.js';
import type { PublishingLeaf, Report } from '#src/tasks/leaf.js';
import { publishingCommands } from '#src/tasks/publishing.js';
import { type Toolchain, toolchainTurboSettings } from '#src/tasks/toolchain.js';
import { cliOnPath, makeDiscovery } from '#test/helpers.js';

const pathCli: CliSource = cliOnPath;

const publisher = (): PublishingLeaf => ({
  name: `publish:${build.packageName()}`,
  publishes: 'coverage',
  task: () => ({}),
});

const coverage = (): Report => ({
  format: 'lcov',
  kind: 'coverage',
  path: `dist/coverage/${build.packageName()}/lcov.info`,
});

// The paths a publishing command passes with --report
const reportsOf = (command: readonly string[]): readonly string[] =>
  command.filter((_arg, index) => command[index - 1] === '--report');

describe.concurrent(publishingCommands, () => {
  it('publishes a report an override declares from its package', ({ expect }) => {
    const leaf = publisher();
    const pkg = build.packageName();
    const report = coverage();

    expect(publishingCommands([leaf], [{ package: pkg, reports: [report] }], pathCli))
      .toStrictEqual([{
        command: ['gtb', 'task', leaf.name, '--package', pkg, '--report', report.path],
        package: pkg,
        task: leaf.name,
      }]);
  });

  it('publishes nothing for reports of a kind the publisher does not publish', ({ expect }) => {
    const findings: Report = { format: 'sarif', kind: 'findings', path: 'dist/findings.sarif' };
    const tasks = [{ package: build.packageName(), reports: [findings] }];

    expect(publishingCommands([publisher()], tasks, pathCli)).toStrictEqual([]);
  });

  it('publishes nothing for an override declaring no reports', ({ expect }) => {
    expect(publishingCommands([publisher()], [{ package: build.packageName() }], pathCli))
      .toStrictEqual([]);
  });

  // turbo.json holds one entry per package task, so a package's reports share one command
  it('publishes each package once, passing every report it declares', ({ expect }) => {
    const pkg = build.packageName();
    const [first, second] = [coverage(), coverage()];
    const tasks = [{ package: pkg, reports: [first] }, { package: pkg, reports: [second] }];

    const commands = publishingCommands([publisher()], tasks, pathCli);

    expect(commands.map(({ command }) => reportsOf(command)))
      .toStrictEqual([[first.path, second.path]]);
  });

  // turbo spawns the command itself, outside pnpm, where a bare gtb resolves only from PATH
  it('runs gtb the way the repository vendoring it needs', ({ expect }) => {
    const tasks = [{ package: build.packageName(), reports: [coverage()] }];
    const cli: CliSource = { dir: '/fake/cli', kind: 'workspace', packageManager: 'pnpm' };

    expect(publishingCommands([publisher()], tasks, cli))
      .toHaveProperty([0, 'command'], expect.arrayContaining(['pnpm', 'run', 'gtb']));
  });
});

describe.concurrent('toolchainTurboSettings (publishing)', () => {
  it('publishes the reports a toolchain\'s overrides declare', ({ expect }) => {
    const leaf = publisher();
    const pkg = build.packageName();
    const toolchains: readonly Toolchain[] = [
      {
        registrations: [],
        turbo: () => ({
          overrides: [{ command: ['tool'], package: pkg, reports: [coverage()], task: 'test' }],
        }),
      },
      { registrations: [{ commandFor: () => defineCommand({}), leaf }] },
    ];

    expect(toolchainTurboSettings(toolchains, makeDiscovery([])).overrides)
      .toContainEqual(expect.objectContaining({ package: pkg, task: leaf.name }));
  });
});

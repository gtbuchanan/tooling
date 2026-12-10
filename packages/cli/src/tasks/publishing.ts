import type { CliSource } from '#src/core/discovery.js';
import { gtbCommand } from '#src/core/gtb-command.js';
import { type PublishingLeaf, type Report, taskCommandName } from '#src/tasks/leaf.js';

/**
 * A task in one package that may declare reports, as a command override does.
 */
export interface ReportingTask {
  readonly package: string;
  readonly reports?: readonly Report[];
}

/**
 * A publishing leaf's command in one package, which turbo runs in place of a
 * script that package can't hold.
 */
export interface PublishingCommand {
  readonly command: readonly [string, ...string[]];
  readonly package: string;
  readonly task: string;
}

// Each package's report paths of one kind, in the order its tasks declare them
const reportsByPackage = (
  tasks: readonly ReportingTask[],
  kind: Report['kind'],
): ReadonlyMap<string, readonly string[]> => new Map(
  [...new Set(tasks.map(task => task.package))].map(pkg => [
    pkg,
    tasks
      .filter(task => task.package === pkg)
      .flatMap(({ reports = [] }) => reports)
      .filter(report => report.kind === kind)
      .map(report => report.path),
  ]),
);

/**
 * The publishing commands for the reports command overrides declare. A leaf
 * publishes the reports other leaves declare through the script it adds to
 * their packages, but an override's package, such as a Cargo crate, has no
 * package.json to hold one, and its reports are known only when turbo.json
 * is generated. So turbo runs the command itself, which names the package
 * and passes its reports, and runs gtb as a command outside pnpm must.
 */
export const publishingCommands = (
  publishers: readonly PublishingLeaf[],
  tasks: readonly ReportingTask[],
  cli: CliSource,
): readonly PublishingCommand[] => publishers.flatMap(({ name, publishes }) =>
  [...reportsByPackage(tasks, publishes)]
    .filter(([, paths]) => paths.length > 0)
    .map(([pkg, paths]): PublishingCommand => ({
      command: [
        ...gtbCommand(cli),
        taskCommandName,
        name,
        '--package',
        pkg,
        ...paths.flatMap(path => ['--report', path]),
      ],
      package: pkg,
      task: name,
    })));

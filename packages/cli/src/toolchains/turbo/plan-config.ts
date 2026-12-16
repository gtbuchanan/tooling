import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import * as v from 'valibot';
import { type WorkspaceDiscovery, isGtbBuild } from '#src/core/discovery.js';
import { jsonContent, sortKeysDeep } from '#src/core/file-writer.js';
import { UnknownRecord } from '#src/core/schemas.js';
import { type Finding, type PlanContext, monorepoFlags } from '#src/tasks/toolchain.js';
import { isTurboBuild } from '#src/toolchains/turbo/capabilities.js';
import { type TurboJson, generateTurboJson } from '#src/toolchains/turbo/config.js';
import { type TurboContext, turboContextOf } from '#src/toolchains/turbo/context.js';
import { checkGenerateConfigs } from '#src/toolchains/turbo/generate-tasks.js';

const TurboJsonSchema = v.looseObject({
  tasks: v.optional(UnknownRecord),
});

const readText = (filePath: string): string | undefined =>
  (statSync(filePath, { throwIfNoEntry: false }) === undefined
    ? undefined
    : readFileSync(filePath, 'utf8'));

// An unparseable file holds no tasks, so a rewrite replaces all of them
const parseTasks = (text: string): Readonly<Record<string, unknown>> => {
  try {
    const result = v.safeParse(TurboJsonSchema, JSON.parse(text));
    return result.success ? result.output.tasks ?? {} : {};
  } catch {
    return {};
  }
};

/*
An ignored task is left as the file has it, kept when present and absent when
not, so `--ignore` exempts it from the comparison.
*/
const expectedTasks = (
  generated: Readonly<Record<string, unknown>>,
  actual: Readonly<Record<string, unknown>>,
  ignored: ReadonlySet<string>,
): Record<string, unknown> => Object.fromEntries([
  ...Object.entries(generated).filter(([name]) => !ignored.has(name)),
  ...Object.entries(actual).filter(([name]) => ignored.has(name)),
]);

/*
 * The root turbo.json as the file holds it and as sync would leave it: the
 * generated tasks, with each ignored one as the file has it.
 */
interface TurboState {
  readonly actual: Readonly<Record<string, unknown>>;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly filePath: string;
  readonly generated: TurboJson;
  readonly text: string | undefined;
}

const readTurboState = (
  { discovery, ignored }: PlanContext,
  turbo: TurboContext,
): TurboState => {
  const filePath = path.join(discovery.rootDir, 'turbo.json');
  const generated = generateTurboJson(turbo);
  const text = readText(filePath);
  const actual = text === undefined ? {} : parseTasks(text);

  return {
    actual,
    expected: expectedTasks(generated.tasks, actual, ignored),
    filePath,
    generated,
    text,
  };
};

const planTurboJson = (
  { actual, expected, filePath, generated, text }: TurboState,
  ignored: ReadonlySet<string>,
): readonly Finding[] => {
  const content = jsonContent(sortKeysDeep({ ...generated, tasks: expected }));
  if (text === content) {
    return [];
  }
  if (text === undefined) {
    return [{ changes: ['missing'], content, kind: 'write', path: filePath }];
  }
  const [first, ...rest] = Object.keys(generated.tasks)
    .filter(name => !ignored.has(name) && !Object.hasOwn(actual, name))
    .map(name => `missing task '${name}'`);

  return [{
    changes: first === undefined ? ['out of date'] : [first, ...rest],
    content,
    kind: 'write',
    path: filePath,
  }];
};

/*
 * Under a flag that discovers packages beyond the JavaScript workspace,
 * turbo treats a single-package repository as a monorepo whose root is
 * `//`, so the bare keys gtb generates for the root's own leaves resolve to
 * the discovered packages instead and silently stop running. A root with no
 * leaves of its own loses nothing, counting the tasks sync would leave, so
 * an ignored leaf the file lacks counts as none. A leaf counts only where it
 * applies to the root: one declared as an override's base, as the upload a
 * Cargo package's coverage pulls in, isn't the root's.
 */
const checkMonorepoFlags = (
  { discovery, graph: { leaves } }: PlanContext,
  { expected, generated: { futureFlags = {} } }: TurboState,
): readonly Finding[] => {
  const flagged = monorepoFlags.filter(flag => Object.hasOwn(futureFlags, flag));
  const { isMonorepo, packages, rootDir } = discovery;
  const rootPackage = packages.find(pkg => pkg.dir === rootDir);
  const hasRootLeaves = rootPackage !== undefined && leaves.some(leaf =>
    leaf.appliesTo(rootPackage) && Object.hasOwn(expected, leaf.name));

  return isMonorepo || !hasRootLeaves || flagged.length === 0
    ? []
    : [{
        kind: 'problem',
        message: `${rootDir}: ${flagged.join(', ')} makes turbo treat the repository as a ` +
          'monorepo, so the root\'s own tasks would stop running — move the package under ' +
          'a pnpm-workspace.yaml package glob',
      }];
};

/*
 * A `turbo.json` at a gtb build's root is sync's own. Once the root stops
 * depending on turbo, sync stops updating it, which would otherwise go
 * unexplained while the file drifts from the task graph.
 */
const leftoverTurboJson = (discovery: WorkspaceDiscovery): readonly Finding[] => {
  const { rootDir } = discovery;
  const isPresent = (): boolean =>
    statSync(path.join(rootDir, 'turbo.json'), { throwIfNoEntry: false })?.isFile() === true;

  return isGtbBuild(discovery) && isPresent()
    ? [{
        kind: 'problem',
        message: `${rootDir}: turbo.json is gtb's, but the root doesn't depend on turbo — ` +
          'add turbo to its devDependencies, or delete turbo.json',
      }]
    : [];
};

/*
 * gtb runs a monorepo's tasks, the root's own included, only through turbo,
 * so a gtb build's monorepo with tasks it doesn't ignore needs turbo. One
 * that doesn't build with gtb gets no turbo config from adding turbo either.
 */
const monorepoWithoutTurbo = ({ discovery, graph, ignored }: PlanContext): readonly Finding[] =>
  (isGtbBuild(discovery) && discovery.isMonorepo && graph.leaves.some(({ name }) =>
    !ignored.has(name) && (graph.applies(name) || graph.appliesAtRoot(name)))
    ? [{
        kind: 'problem',
        message: `${discovery.rootDir}: gtb runs a monorepo's tasks only through turbo — ` +
          'add turbo to the root\'s devDependencies',
      }]
    : []);

/**
 * The root `turbo.json`, which gtb generates whole from `turbo` where the
 * caller already built it, and the rules over the package configurations its
 * generate tasks need, which only a hand edit satisfies. A repo that doesn't
 * build with gtb and turbo gets neither. A gtb build without turbo is told
 * why a `turbo.json` it still holds no longer updates, and, as a monorepo
 * with tasks, that it needs turbo to run them.
 */
export const planTurbo = (
  context: PlanContext,
  turbo: TurboContext = turboContextOf(context),
): readonly Finding[] => {
  if (!isTurboBuild(context.discovery)) {
    // Adding turbo answers a leftover turbo.json too, where deleting it wouldn't
    const needsTurbo = monorepoWithoutTurbo(context);

    return needsTurbo.length > 0 ? needsTurbo : leftoverTurboJson(context.discovery);
  }

  const state = readTurboState(context, turbo);

  return [
    ...planTurboJson(state, context.ignored),
    ...checkGenerateConfigs(context.discovery, context.ignored)
      .map((message): Finding => ({ kind: 'problem', message })),
    ...checkMonorepoFlags(context, state),
  ];
};

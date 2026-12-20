import path from 'node:path';
import * as v from 'valibot';
import { jsonContent, readJsonFile, sortKeysDeep } from '#src/core/file-writer.js';
import { ManifestSchema } from '#src/core/manifest.js';
import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { isTurboBuild } from '#src/toolchains/turbo/capabilities.js';
import {
  forbiddenRootScripts,
  generatePackageScripts,
  generateRootScripts,
  retiredScripts,
  staleAliasScripts,
  staleLeafScripts,
} from '#src/toolchains/turbo/config.js';
import { type TurboContext, turboContextOf } from '#src/toolchains/turbo/context.js';

/*
What a script needs, or nothing when it already holds what it should. Without
force an existing value is the author's, so only a missing script changes.
*/
const scriptChange = (
  existing: Readonly<Record<string, string>>,
  name: string,
  value: string,
  isForce: boolean,
): string | undefined => {
  if (!Object.hasOwn(existing, name)) {
    return `missing script '${name}'`;
  }

  return isForce && existing[name] !== value ? `script '${name}' should be '${value}'` : undefined;
};

const planManifestScripts = (
  dir: string,
  expected: Readonly<Record<string, string>>,
  { discovery, force, graph, ignored }: PlanContext,
  turbo: TurboContext,
): readonly Finding[] => {
  const filePath = path.join(dir, 'package.json');
  /*
  Rewrites the raw object rather than the parsed one, since the schema
  reorders keys and package.json has a conventional order.
  */
  const raw = readJsonFile(filePath);
  const existing = v.parse(ManifestSchema, raw).scripts ?? {};
  const changed = Object.entries(expected)
    .filter(([name]) => !ignored.has(name))
    .flatMap(([name, value]) => {
      const change = scriptChange(existing, name, value, force);
      return change === undefined ? [] : { change, name, value };
    });
  const staleLeaves = staleLeafScripts(graph.leaves, existing, expected, discovery.cli)
    .filter(name => !ignored.has(name));
  const staleAliases = (dir === discovery.rootDir
    ? staleAliasScripts(turbo, existing)
    : [])
    .filter(name => !ignored.has(name));
  const retired = retiredScripts(existing).filter(name => !ignored.has(name));
  const stale = new Set([...staleLeaves, ...staleAliases, ...retired]);
  const [first, ...rest] = [
    ...changed.map(({ change }) => change),
    ...staleLeaves.map(name => `script '${name}' runs a leaf that no longer applies`),
    ...staleAliases.map(name => `script '${name}' re-enters turbo from the task it aliases`),
    ...retired.map(name => `script '${name}' runs a command gtb no longer has`),
  ];
  if (first === undefined) {
    return [];
  }
  const scripts = {
    ...Object.fromEntries(Object.entries(existing).filter(([name]) => !stale.has(name))),
    ...Object.fromEntries(changed.map(({ name, value }) => [name, value])),
  };

  return [{
    changes: [first, ...rest],
    content: jsonContent({ ...raw, scripts: sortKeysDeep(scripts) }),
    kind: 'write',
    path: filePath,
  }];
};

/**
 * Flags root scripts that shadow a turbo aggregate: in a single-package repo
 * any aggregate, in a monorepo those the root carries as `//#` tasks, as
 * `forbiddenRootScripts` explains. Sync deletes the alias it once wrote
 * itself; any other script there is the author's to delete, so each is a
 * problem rather than a write.
 */
const planShadowedAggregates = (
  turbo: TurboContext,
  ignored: ReadonlySet<string>,
): readonly Finding[] => {
  const { discovery } = turbo.graph;
  const forbidden = forbiddenRootScripts(turbo).filter(name => !ignored.has(name));
  if (forbidden.length === 0) {
    return [];
  }
  const scripts = v.parse(ManifestSchema, readJsonFile(
    path.join(discovery.rootDir, 'package.json'),
  )).scripts ?? {};

  const aliases = new Set(staleAliasScripts(turbo, scripts));

  return forbidden
    .filter(name => Object.hasOwn(scripts, name) && !aliases.has(name))
    .map(name => ({
      kind: 'problem',
      message: `${discovery.rootDir}: script '${name}' shadows the turbo task of the ` +
        `same name — delete it and run 'gtb turbo run ${name}' instead`,
    }));
};

interface ScriptTarget {
  readonly dir: string;
  readonly scripts: Readonly<Record<string, string>>;
}

const mergeScripts = (targets: readonly ScriptTarget[]): Record<string, string> =>
  Object.fromEntries(targets.flatMap(({ scripts }) => Object.entries(scripts)));

/**
 * The `package.json` scripts every package and the root run their tasks
 * through, rendered from `turbo` where the caller already built it. A repo
 * that doesn't build with gtb gets none.
 */
export const planScripts = (
  context: PlanContext,
  turbo: TurboContext = turboContextOf(context),
): readonly Finding[] => {
  const { discovery, graph, ignored } = context;
  if (!isTurboBuild(discovery)) {
    return [];
  }
  const targets: readonly ScriptTarget[] = [
    ...discovery.packages.map(pkg => ({
      dir: pkg.dir,
      scripts: generatePackageScripts(graph.leaves, pkg, discovery.cli),
    })),
    { dir: discovery.rootDir, scripts: generateRootScripts(turbo) },
  ];
  // A single-package root is also its package, and one file takes one write
  const byDir = Map.groupBy(targets, ({ dir }) => dir);

  return [
    ...[...byDir].flatMap(([dir, group]) =>
      planManifestScripts(dir, mergeScripts(group), context, turbo)),
    ...planShadowedAggregates(turbo, ignored),
  ];
};

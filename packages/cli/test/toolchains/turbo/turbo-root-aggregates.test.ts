import { describe, it } from 'vitest';
import type { Capability } from '#src/core/capability.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { published } from '#src/toolchains/npm/capabilities.js';
import { skills } from '#src/toolchains/skills/capabilities.js';
import {
  forbiddenRootScripts,
  generateRootScripts,
  generateTurboJson,
} from '#src/toolchains/turbo/turbo-config.js';
import { typescript, typescriptSources } from '#src/toolchains/typescript/capabilities.js';
import { vitestTests } from '#src/toolchains/vitest/capabilities.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

const packageCapabilities = new Set([eslint, typescript, vitestTests, published, skills]);

const monorepoWithRoot = (
  rootCapabilities: ReadonlySet<Capability>,
): ReturnType<typeof makeDiscovery> =>
  makeDiscovery(
    [makePackage({ capabilities: packageCapabilities })],
    { capabilities: rootCapabilities, isMonorepo: true },
  );

const fullRoot = (): ReturnType<typeof makeDiscovery> =>
  monorepoWithRoot(new Set([eslint, typescriptSources, skills]));

/*
 * Turbo applies an aggregate's definition to every package, so a root leaf
 * listed there becomes a dependency of each package's aggregate and salts its
 * hash with every root file.
 */
describe.concurrent('generateTurboJson — package aggregates', () => {
  it.for([
    ['lint', ['lint:eslint']],
    ['typecheck', ['typecheck:ts']],
    ['check', ['typecheck', 'lint', 'test:vitest:fast']],
  ] as const)('%s lists no root task', ([name, members], { expect }) => {
    const discovery = fullRoot();
    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks[name]?.dependsOn).toStrictEqual(members);
  });

  it('build lists no root task', ({ expect }) => {
    const discovery = fullRoot();
    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks['build']?.dependsOn).not.toContain('//#deploy:skills');
  });
});

describe.concurrent('generateTurboJson — root aggregates', () => {
  it.for([
    ['//#lint', ['//#lint:eslint']],
    ['//#typecheck', ['//#typecheck:ts']],
    ['//#check', ['//#typecheck', '//#lint']],
    ['//#build:ci', ['//#check']],
    ['//#build', ['//#check', '//#deploy:skills']],
  ] as const)('%s chains the root\'s own tasks', ([name, members], { expect }) => {
    const discovery = fullRoot();
    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks[name]?.dependsOn).toStrictEqual(members);
  });

  it('//#check lists only the root aggregates that have members', ({ expect }) => {
    const discovery = monorepoWithRoot(new Set([eslint]));
    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks['//#check']?.dependsOn).toStrictEqual(['//#lint']);
  });

  it('//#build runs root skills without a root check', ({ expect }) => {
    const discovery = monorepoWithRoot(new Set([skills]));
    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks['//#build']?.dependsOn).toStrictEqual(['//#deploy:skills']);
  });

  it.for(['//#lint', '//#typecheck', '//#check', '//#build:ci', '//#build'])(
    'omits %s when the root has no leaves',
    (name, { expect }) => {
      const discovery = monorepoWithRoot(new Set());
      const { tasks } = generateTurboJson(turboContext(discovery));

      expect(tasks).not.toHaveProperty([name]);
    },
  );

  it('emits no root aggregates in a single-package repo', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: packageCapabilities })]);

    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(Object.keys(tasks).filter(key => key.startsWith('//#'))).toStrictEqual([]);
  });
});

/*
 * A root script named for an aggregate the root also carries as a `//#` task
 * becomes that task's command, so an alias calling turbo would re-enter it.
 */
describe.concurrent('generateRootScripts — root aggregates', () => {
  it.for(['build', 'build:ci', 'check'])(
    'omits the %s alias when the root carries that aggregate',
    (name, { expect }) => {
      const discovery = fullRoot();

      expect(generateRootScripts(turboContext(discovery))).not.toHaveProperty([name]);
    },
  );

  it('keeps aliases for aggregates the root does not carry', ({ expect }) => {
    const discovery = fullRoot();

    expect(generateRootScripts(turboContext(discovery))).toHaveProperty(['pack']);
  });

  it('keeps the check alias when the root has no leaves', ({ expect }) => {
    const discovery = monorepoWithRoot(new Set());

    expect(generateRootScripts(turboContext(discovery))).toHaveProperty(['check']);
  });
});

describe.concurrent('forbiddenRootScripts — root aggregates', () => {
  it('lists the aggregates the monorepo root carries', ({ expect }) => {
    const discovery = fullRoot();

    expect(forbiddenRootScripts(turboContext(discovery)))
      .toStrictEqual(['build', 'build:ci', 'check', 'lint', 'typecheck']);
  });
});

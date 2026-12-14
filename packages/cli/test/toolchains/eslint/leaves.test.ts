import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import type { Capability } from '#src/core/capability.js';
import { createTaskGraph } from '#src/tasks/graph.js';
import type { Leaf } from '#src/tasks/leaf.js';
import { eslint } from '#src/toolchains/eslint/capabilities.js';
import { lintEslintLeaf } from '#src/toolchains/eslint/leaves.js';
import { leaves } from '#src/toolchains/index.js';
import { leafTurboTask } from '#src/toolchains/turbo/leaf-tasks.js';
import {
  generatePackageScripts,
  generateRequiredRootScripts,
  generateTurboJson,
} from '#src/toolchains/turbo/turbo-config.js';
import { typescript } from '#src/toolchains/typescript/capabilities.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

const monorepoWithRootEslint = (): ReturnType<typeof makeDiscovery> =>
  makeDiscovery(
    [
      makePackage({ capabilities: new Set([eslint]) }),
      makePackage({ capabilities: new Set([eslint]) }),
    ],
    { capabilities: new Set([eslint]) },
  );

describe.concurrent('generateTurboJson — root lint', () => {
  it('emits //#lint:eslint when monorepo root has ESLint', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootEslint()));

    expect(result.tasks).toHaveProperty('//#lint:eslint');
  });

  it('omits //#lint:eslint in single-package repos', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage({ capabilities: new Set([eslint]) })],
      { capabilities: new Set([eslint]) },
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('//#lint:eslint');
  });

  it('omits //#lint:eslint when monorepo root has no ESLint', ({ expect }) => {
    const discovery = makeDiscovery(
      [
        makePackage({ capabilities: new Set([eslint]) }),
        makePackage({ capabilities: new Set([eslint]) }),
      ],
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('//#lint:eslint');
  });

  it('//#lint:eslint subtracts package globs from defaults', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootEslint()));
    const inputs = result.tasks['//#lint:eslint']?.inputs ?? [];

    expect(inputs).toContain('$TURBO_DEFAULT$');
    expect(inputs).toContain('!packages/*/**');
  });

  /*
   * A package without ESLint of its own has no per-package lint:eslint, so
   * subtracting it from the root's lint would leave its files linted by
   * nothing. The root config is what reaches them, so the root has to keep
   * them in both its run and its cache inputs.
   */
  it('keeps a glob whose packages do not lint themselves', ({ expect }) => {
    const unlintedGlob = build.packageName();
    const lintedParent = build.packageName();
    const lintedGlob = `${lintedParent}/*`;
    const base = makeDiscovery([], { capabilities: new Set([eslint]) });
    const unlintedDir = `${base.rootDir}/${unlintedGlob}`;
    const lintedDirs = [build.packageName(), build.packageName()]
      .map(name => `${base.rootDir}/${lintedParent}/${name}`);
    const discovery = {
      ...base,
      isMonorepo: true,
      packageGlobs: [
        { dirs: [unlintedDir], pattern: unlintedGlob },
        { dirs: lintedDirs, pattern: lintedGlob },
      ],
      packages: [
        makePackage({ dir: unlintedDir }),
        ...lintedDirs.map(dir => makePackage({ capabilities: new Set([eslint]), dir })),
      ],
    };

    expect(generateTurboJson(turboContext(discovery)).tasks['//#lint:eslint']?.inputs)
      .toStrictEqual(['$TURBO_DEFAULT$', `!${lintedGlob}/**`]);
    expect(generateRequiredRootScripts(turboContext(discovery))['lint:eslint'])
      .toBe(`gtb task lint:eslint . --ignore-pattern "${lintedGlob}/**"`);
  });

  it('subtracts only the linting packages of a mixed glob', ({ expect }) => {
    const parent = build.packageName();
    const linted = `${parent}/${build.packageName()}`;
    const base = makeDiscovery([], { capabilities: new Set([eslint]) });
    const lintedDir = `${base.rootDir}/${linted}`;
    const unlintedDir = `${base.rootDir}/${parent}/${build.packageName()}`;
    const discovery = {
      ...base,
      isMonorepo: true,
      packageGlobs: [{ dirs: [lintedDir, unlintedDir], pattern: `${parent}/*` }],
      packages: [
        makePackage({ capabilities: new Set([eslint]), dir: lintedDir }),
        makePackage({ dir: unlintedDir }),
      ],
    };

    expect(generateTurboJson(turboContext(discovery)).tasks['//#lint:eslint']?.inputs)
      .toStrictEqual(['$TURBO_DEFAULT$', `!${linted}/**`]);
    expect(generateRequiredRootScripts(turboContext(discovery))['lint:eslint'])
      .toBe(`gtb task lint:eslint . --ignore-pattern "${linted}/**"`);
  });

  it('root lint aggregate depends on //#lint:eslint when root has ESLint', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootEslint()));

    expect(result.tasks['//#lint']?.dependsOn).toStrictEqual(['//#lint:eslint']);
  });

  it('package lint aggregate omits //#lint:eslint when root has ESLint', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootEslint()));

    expect(result.tasks['lint']?.dependsOn).toStrictEqual(['lint:eslint']);
  });

  it('checks //#lint:eslint when only the monorepo root has ESLint', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage(), makePackage()],
      { capabilities: new Set([eslint]) },
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['//#check']?.dependsOn).toStrictEqual(['//#lint']);
  });

  it('declares no package lint when only the monorepo root has ESLint', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage(), makePackage()],
      { capabilities: new Set([eslint]) },
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty(['lint']);
  });
});

describe.concurrent(generateTurboJson, () => {
  it('lint:eslint depends on generate when generate exists', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ generateScripts: ['generate:test'], capabilities: new Set([eslint]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['lint:eslint']?.dependsOn).toContain('generate');
  });

  it('includes lint:eslint when any package has ESLint', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).toHaveProperty('lint:eslint');
  });

  it('lint:eslint includes root config in inputs', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));
    const task = result.tasks['lint:eslint'];

    expect(task?.inputs).toContain('$TURBO_ROOT$/eslint.config.*');
  });

  it('lint:eslint includes eslint cache in outputs', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));
    const task = result.tasks['lint:eslint'];

    expect(task?.outputs).toContain('dist/.eslintcache');
  });

  it('lint:eslint caches its findings log', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['lint:eslint']?.outputs).toContain('dist/findings/eslint.sarif');
  });

  it('//#lint:eslint caches its findings log', ({ expect }) => {
    const result = generateTurboJson(turboContext(monorepoWithRootEslint()));

    expect(result.tasks['//#lint:eslint']?.outputs).toContain('dist/findings/eslint.sarif');
  });

  it('lint:eslint declares its findings log as a report', ({ expect }) => {
    expect(lintEslintLeaf.reports).toStrictEqual([
      { format: 'sarif', kind: 'findings', path: 'dist/findings/eslint.sarif' },
    ]);
  });

  it('prunes typecheck:ts from lint dependsOn when no TypeScript', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));
    const lintEslint = result.tasks['lint:eslint'];

    expect(lintEslint?.dependsOn).not.toContain('typecheck:ts');
  });

  it('includes typecheck:ts in lint dependsOn when TypeScript exists', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([eslint, typescript]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));
    const lintEslint = result.tasks['lint:eslint'];

    expect(lintEslint?.dependsOn).toContain('typecheck:ts');
  });

  /*
   * A root task reaches the workspace packages the root depends on only
   * through `^transit`; without it, an edit to a root-consumed package (the
   * ESLint config the root lints with) replays the root's cached pass.
   */
  it('//#lint:eslint depends on the root\'s workspace dependencies', ({ expect }) => {
    const discovery = makeDiscovery(
      [
        makePackage({ capabilities: new Set([eslint]) }),
        makePackage({ capabilities: new Set([eslint]) }),
      ],
      { capabilities: new Set([eslint]) },
    );

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['//#lint:eslint']?.dependsOn).toStrictEqual(['^transit']);
  });

  /*
   * lint:eslint would otherwise inherit the propagation through its
   * same-package typecheck:ts dep — an edge consumers are told they may drop,
   * and one that isn't generated at all without TypeScript.
   */
  it('lint:eslint depends on transit with no typecheck:ts to inherit from', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([eslint]) })]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['lint:eslint']?.dependsOn).toStrictEqual(['transit']);
  });

  it('lint:eslint keeps both edges when TypeScript exists', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([eslint, typescript]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['lint:eslint']?.dependsOn).toStrictEqual(['typecheck:ts', 'transit']);
  });
});

describe.concurrent('lint:eslint under a superseded typecheck:ts', () => {
  const vue: Capability = { detect: () => true, name: 'vue' };
  const typecheckVueLeaf: Leaf = {
    appliesTo: pkg => pkg.capabilities.has(vue),
    name: 'typecheck:vue',
    supersedes: ['typecheck:ts'],
    task: () => ({}),
  };

  /*
   * Where another checker takes over from tsc, lint must still wait on a type
   * check, without the ESLint toolchain naming whichever checker that is.
   */
  it('waits on whatever supersedes typecheck:ts', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([eslint, typescript]) }),
      makePackage({ capabilities: new Set([eslint, typescript, vue]) }),
    ]);
    const graph = createTaskGraph([...leaves, typecheckVueLeaf], discovery);

    expect(leafTurboTask(lintEslintLeaf, graph).dependsOn)
      .toStrictEqual(['typecheck:ts', 'typecheck:vue', 'transit']);
  });
});

describe.concurrent(generatePackageScripts, () => {
  it('generates lint:eslint for ESLint packages', ({ expect }) => {
    const caps = makePackage({ capabilities: new Set([eslint]) });

    const result = generatePackageScripts(leaves, caps, { kind: 'path' });

    expect(result).toHaveProperty('lint:eslint', 'gtb task lint:eslint');
  });
});

describe.concurrent(generateRequiredRootScripts, () => {
  it('adds root lint:eslint when monorepo root has ESLint', ({ expect }) => {
    const discovery = makeDiscovery(
      [
        makePackage({ capabilities: new Set([eslint]) }),
        makePackage({ capabilities: new Set([eslint]) }),
      ],
      { capabilities: new Set([eslint]) },
    );

    const result = generateRequiredRootScripts(turboContext(discovery));

    expect(result['lint:eslint']).toBe(
      'gtb task lint:eslint . --ignore-pattern "packages/*/**"',
    );
  });

  it('omits root lint:eslint when root has no ESLint', ({ expect }) => {
    const discovery = makeDiscovery(
      [
        makePackage({ capabilities: new Set([eslint]) }),
        makePackage({ capabilities: new Set([eslint]) }),
      ],
    );

    const result = generateRequiredRootScripts(turboContext(discovery));

    expect(result).not.toHaveProperty('lint:eslint');
  });
});

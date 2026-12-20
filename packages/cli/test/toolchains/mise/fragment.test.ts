import * as build from '@gtbuchanan/test-utils/builders';
import { parse as parseToml } from 'smol-toml';
import { describe, it } from 'vitest';
import type { HkMiseInput } from '#src/toolchains/hk/mise-config.js';
import { generateMiseFragment } from '#src/toolchains/mise/fragment.js';

const withHk: HkMiseInput = {
  cli: { kind: 'dependency', packageManager: 'pnpm' },
  root: { hkFiles: ['.config/hk.pkl'] },
};
const withoutHk: HkMiseInput = { ...withHk, root: { hkFiles: [] } };

const skillsOf = (): Record<string, string> => {
  const name = build.packageName();

  return { [name]: `skills/${name}` };
};

describe.concurrent(generateMiseFragment, () => {
  it.for([
    ['with', withHk],
    ['without', withoutHk],
  ] as const)('sets the shared settings in a repo %s hk', ([, discovery], { expect }) => {
    const parsed = parseToml(generateMiseFragment(discovery));

    expect(parsed).toMatchObject({
      env: { DO_NOT_TRACK: '1' },
      min_version: '2026.12.4',
      settings: {
        lockfile: true,
        minimum_release_age: '3d',
        minimum_release_age_excludes: ['github:gtbuchanan/*', 'npm:@gtbuchanan/*'],
      },
    });
  });

  // Formatted as the pre-commit TOML formatter wants, so it never fights sync
  it('writes an array with no padding inside its brackets', ({ expect }) => {
    expect(generateMiseFragment(withoutHk)).toContain(
      'minimum_release_age_excludes = ["github:gtbuchanan/*", "npm:@gtbuchanan/*"]\n',
    );
  });

  it('writes a task\'s depends with no padding inside its brackets', ({ expect }) => {
    const tasks = { check: { depends: ['lint:*', 'test:*:fast'], description: 'Check' } };

    expect(generateMiseFragment(withoutHk, { tasks }))
      .toContain('depends = ["lint:*", "test:*:fast"]\n');
  });

  it('wires hk into mise in a repo with an hk config', ({ expect }) => {
    const parsed = parseToml(generateMiseFragment(withHk));

    expect(parsed).toMatchObject({
      env: { HK_MISE: '1' },
      hooks: { postinstall: 'hk install --mise' },
      tasks: {
        'hk:all': { run: 'pnpm exec gtb hk all' },
        'hk:base': { run: 'pnpm exec gtb hk base' },
      },
    });
  });

  it('declares each skill it is given as a path source', ({ expect }) => {
    const name = build.packageName();
    const dir = `skills/${name}`;

    const parsed = parseToml(generateMiseFragment(withoutHk, { skills: { [name]: dir } }));

    expect(parsed).toHaveProperty(['skills', name], { source: `path:${dir}` });
  });

  // mise ignores [skills] without it
  it('turns on experimental features where it declares skills', ({ expect }) => {
    const parsed = parseToml(generateMiseFragment(withoutHk, { skills: skillsOf() }));

    expect(parsed).toHaveProperty(['settings', 'experimental'], true);
  });

  it('leaves experimental features off where it declares no skills', ({ expect }) => {
    const parsed = parseToml(generateMiseFragment(withoutHk));

    expect(parsed).not.toHaveProperty(['settings', 'experimental']);
  });

  // mise removes only the links it recorded making
  it('links the skills after every install, removing stale links', ({ expect }) => {
    const parsed = parseToml(generateMiseFragment(withoutHk, { skills: skillsOf() }));

    expect(parsed).toHaveProperty(['hooks', 'postinstall'], 'mise skills sync --prune');
  });

  it('links the skills after hk installs its hooks', ({ expect }) => {
    const parsed = parseToml(generateMiseFragment(withHk, { skills: skillsOf() }));

    expect(parsed).toHaveProperty(
      ['hooks', 'postinstall'],
      ['hk install --mise', 'mise skills sync --prune'],
    );
  });

  // A task regenerating identical content would otherwise rerun its dependents
  it('hashes source contents where a task tracks sources', ({ expect }) => {
    const task = { description: 'Lint', run: 'lint', sources: ['src/**'] };

    const parsed = parseToml(generateMiseFragment(withoutHk, { tasks: { lint: task } }));

    expect(parsed).toHaveProperty(['settings', 'task', 'source_freshness_hash_contents'], true);
  });

  // The setting is global, so the repository's own tasks keep mise's default
  it('leaves source freshness alone where no task tracks sources', ({ expect }) => {
    const task = { description: 'Lint', run: 'lint' };

    const parsed = parseToml(generateMiseFragment(withoutHk, { tasks: { lint: task } }));

    expect(parsed).not.toHaveProperty(['settings', 'task']);
  });

  it('writes the tasks it is given', ({ expect }) => {
    const tasks = { check: { description: 'Run turbo\'s check', run: 'gtb turbo run check' } };

    const parsed = structuredClone(parseToml(generateMiseFragment(withoutHk, { tasks })));

    expect(parsed).toHaveProperty('tasks', tasks);
  });

  it('lists every task in name order', ({ expect }) => {
    const task = { description: 'Run turbo\'s aggregate', run: 'gtb turbo run' };

    const tasks = { 'build': task, 'test:slow': task };

    const parsed = parseToml(generateMiseFragment(withHk, { tasks }));

    expect(Object.keys(parsed['tasks'] ?? {}))
      .toStrictEqual(['build', 'hk:all', 'hk:base', 'test:slow']);
  });

  it('leaves hk out of a repo without an hk config', ({ expect }) => {
    // Cloned into plain objects: smol-toml builds null-prototype tables
    const parsed = structuredClone(parseToml(generateMiseFragment(withoutHk)));

    expect(parsed).toStrictEqual({
      env: { DO_NOT_TRACK: '1' },
      min_version: '2026.12.4',
      settings: {
        lockfile: true,
        minimum_release_age: '3d',
        minimum_release_age_excludes: ['github:gtbuchanan/*', 'npm:@gtbuchanan/*'],
      },
    });
  });
});

import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import type { Capability } from '#src/core/capability.js';
import type { ProbeSource } from '#src/core/probe.js';
import { miseFragmentFileName } from '#src/toolchains/mise/fragment.js';
import {
  type MiseRun,
  ignoredConfigPaths,
  interpretMiseTasks,
  localMiseConfigs,
  miseProbeEnvironment,
  miseTasks,
} from '#src/toolchains/mise/tasks.js';
import { createTempDir } from '#test/helpers.js';

const rootDir = (): string => `/${faker.lorem.word()}/${faker.lorem.word()}`;

const taskName = (): string => `${faker.lorem.word()}:${faker.lorem.word()}`;

// One task as `mise tasks --json` prints it, less the fields gtb never reads
const taskJson = (
  name: string,
  source: string,
  { aliases = [], isGlobal = false }: { aliases?: readonly string[]; isGlobal?: boolean } = {},
): Record<string, unknown> =>
  ({ aliases, depends: [], global: isGlobal, hide: false, name, run: ['true'], source });

const sourceAt = (dir: string, miseFiles: readonly string[]): ProbeSource =>
  ({ capabilities: new Set<Capability>(), dir, miseFiles });

const exitedWith = (tasks: readonly Record<string, unknown>[]): MiseRun =>
  ({ code: 0, kind: 'exited', stderr: '', stdout: JSON.stringify(tasks) });

describe.concurrent(interpretMiseTasks, () => {
  // A machine without mise can't list the tasks, which no fix in the repository changes
  it('reports mise that could not start as unavailable', ({ expect }) => {
    const message = faker.lorem.sentence();

    const result = interpretMiseTasks({ code: 'ENOENT', kind: 'unspawned', message }, rootDir());

    expect(result)
      .toStrictEqual({ kind: 'unavailable', message: `mise could not start: ${message}` });
  });

  // ENOBUFS, say, cuts short a mise that started, so the listing failed
  it('reports a run cut short as failed', ({ expect }) => {
    const message = faker.lorem.sentence();

    const result = interpretMiseTasks({ code: 'ENOBUFS', kind: 'unspawned', message }, rootDir());

    expect(result).toStrictEqual({ kind: 'failed', message: `mise tasks failed: ${message}` });
  });

  it('reports a failed run with its exit code and what mise printed', ({ expect }) => {
    const code = faker.number.int({ max: 255, min: 1 });
    const stderr = faker.lorem.sentence();

    const result = interpretMiseTasks({ code, kind: 'exited', stderr, stdout: '' }, rootDir());

    expect(result).toStrictEqual({
      kind: 'failed',
      message: `mise tasks failed (exit ${String(code)}): ${stderr}`,
    });
  });

  it('reports a silent failed run by its exit code alone', ({ expect }) => {
    const code = faker.number.int({ max: 255, min: 1 });

    const result = interpretMiseTasks({ code, kind: 'exited', stderr: '', stdout: '' }, rootDir());

    expect(result)
      .toStrictEqual({ kind: 'failed', message: `mise tasks failed (exit ${String(code)})` });
  });

  it('reports output it cannot read', ({ expect }) => {
    const run: MiseRun = { code: 0, kind: 'exited', stderr: '', stdout: faker.lorem.word() };

    const result = interpretMiseTasks(run, rootDir());

    expect(result).toStrictEqual({
      kind: 'failed',
      message: 'mise tasks printed output gtb cannot read',
    });
  });

  it('lists a task with its source relative to the root', ({ expect }) => {
    const root = rootDir();
    const name = taskName();

    const result = interpretMiseTasks(exitedWith([taskJson(name, `${root}/mise.toml`)]), root);

    expect(result).toStrictEqual({
      kind: 'resolved',
      tasks: [{ aliases: [], name, source: 'mise.toml' }],
    });
  });

  // mise runs a task by any of its aliases, which a generated task would take over
  it('lists a task with its aliases', ({ expect }) => {
    const root = rootDir();
    const aliases = [taskName(), taskName()];
    const run = exitedWith([taskJson(taskName(), `${root}/mise.toml`, { aliases })]);

    const result = interpretMiseTasks(run, root);

    expect(result).toHaveProperty(['tasks', 0, 'aliases'], aliases);
  });

  it('leaves out a global task', ({ expect }) => {
    const root = rootDir();
    const run = exitedWith([taskJson(taskName(), `${root}/mise.toml`, { isGlobal: true })]);

    const result = interpretMiseTasks(run, root);

    expect(result).toStrictEqual({ kind: 'resolved', tasks: [] });
  });

  it('leaves out a task defined above the root', ({ expect }) => {
    const root = rootDir();
    const run = exitedWith([taskJson(taskName(), `${root}/../mise.toml`)]);

    const result = interpretMiseTasks(run, root);

    expect(result).toStrictEqual({ kind: 'resolved', tasks: [] });
  });

  it('sorts the tasks by name', ({ expect }) => {
    const root = rootDir();
    const source = `${root}/mise-tasks/build`;

    const result = interpretMiseTasks(
      exitedWith([taskJson('test:fast', source), taskJson('check', source)]),
      root,
    );

    expect(result).toHaveProperty('tasks', [
      { aliases: [], name: 'check', source: 'mise-tasks/build' },
      { aliases: [], name: 'test:fast', source: 'mise-tasks/build' },
    ]);
  });
});

describe.concurrent(ignoredConfigPaths, () => {
  it('ignores the paths alone where nothing else is ignored', ({ expect }) => {
    const fragment = path.join(rootDir(), miseFragmentFileName);
    const local = path.join(rootDir(), 'mise.local.toml');

    expect(ignoredConfigPaths(undefined, [fragment, local]))
      .toBe(`${fragment}${path.delimiter}${local}`);
  });

  it('keeps the paths the environment already ignores', ({ expect }) => {
    const existing = path.join(rootDir(), 'mise.toml');
    const fragment = path.join(rootDir(), miseFragmentFileName);

    expect(ignoredConfigPaths(existing, [fragment]))
      .toBe(`${existing}${path.delimiter}${fragment}`);
  });
});

describe.concurrent(miseProbeEnvironment, () => {
  // MISE_ENV loads one developer's or job's env-specific config
  it('drops MISE_ENV', ({ expect }) => {
    const env = miseProbeEnvironment({ MISE_ENV: faker.lorem.word() }, []);

    expect(env).not.toHaveProperty('MISE_ENV');
  });

  it('ignores the paths it is given', ({ expect }) => {
    const fragment = path.join(rootDir(), miseFragmentFileName);

    const env = miseProbeEnvironment({}, [fragment]);

    expect(env).toHaveProperty('MISE_IGNORED_CONFIG_PATHS', fragment);
  });
});

describe.concurrent(localMiseConfigs, () => {
  it('lists the local configs mise reads by name', ({ expect }) => {
    const dir = rootDir();

    expect(localMiseConfigs(dir)).toContain(path.join(dir, 'mise.local.toml'));
  });

  it('lists a local config in conf.d', ({ expect }) => {
    const dir = createTempDir();
    const confD = path.join(dir, '.config/mise/conf.d');
    mkdirSync(confD, { recursive: true });
    const local = path.join(confD, `${faker.lorem.word()}.local.toml`);
    writeFileSync(local, '');

    expect(localMiseConfigs(dir)).toContain(local);
  });

  it('leaves out a shared config in conf.d', ({ expect }) => {
    const dir = createTempDir();
    const confD = path.join(dir, '.config/mise/conf.d');
    mkdirSync(confD, { recursive: true });
    const shared = path.join(confD, `${faker.lorem.word()}.toml`);
    writeFileSync(shared, '');

    expect(localMiseConfigs(dir)).not.toContain(shared);
  });
});

describe.concurrent('miseTasks probe', () => {
  it('skips mise where the root holds no mise config', ({ expect }) => {
    const source = sourceAt(rootDir(), ['mise.lock']);

    expect(miseTasks.collect(source)).toStrictEqual({ kind: 'absent' });
  });

  it('reads the repository\'s tasks past gtb\'s fragment', { tags: ['slow'] }, ({ expect }) => {
    const dir = createTempDir();
    const own = faker.lorem.word();
    writeFileSync(path.join(dir, 'mise.toml'), `[tasks.${own}]\nrun = "true"\n`);
    const fragment = path.join(dir, miseFragmentFileName);
    mkdirSync(path.dirname(fragment), { recursive: true });
    writeFileSync(fragment, `[tasks.${own}-generated]\nrun = "true"\n`);

    expect(miseTasks.collect(sourceAt(dir, ['mise.toml']))).toStrictEqual({
      kind: 'resolved',
      tasks: [{ aliases: [], name: own, source: 'mise.toml' }],
    });
  });

  // A machine-local config would otherwise change the committed fragment per machine
  it('leaves out a task from a local config', { tags: ['slow'] }, ({ expect }) => {
    const dir = createTempDir();
    const own = faker.lorem.word();
    writeFileSync(path.join(dir, 'mise.toml'), `[tasks.${own}]\nrun = "true"\n`);
    writeFileSync(path.join(dir, 'mise.local.toml'), `[tasks.${own}-local]\nrun = "true"\n`);

    expect(miseTasks.collect(sourceAt(dir, ['mise.toml']))).toStrictEqual({
      kind: 'resolved',
      tasks: [{ aliases: [], name: own, source: 'mise.toml' }],
    });
  });

  // mise lists only the local task, which would hide that the repository shares one by that name
  it('reads a shared task past a local config overriding it', { tags: ['slow'] }, ({ expect }) => {
    const dir = createTempDir();
    const own = faker.lorem.word();
    writeFileSync(path.join(dir, 'mise.toml'), `[tasks.${own}]\nrun = "true"\n`);
    writeFileSync(path.join(dir, 'mise.local.toml'), `[tasks.${own}]\nrun = "false"\n`);

    expect(miseTasks.collect(sourceAt(dir, ['mise.toml']))).toStrictEqual({
      kind: 'resolved',
      tasks: [{ aliases: [], name: own, source: 'mise.toml' }],
    });
  });

  // mise reports each source by its resolved path, which a symlinked root doesn't match
  it('reads the tasks of a root reached through a symlink', { tags: ['slow'] }, ({ expect }) => {
    const real = createTempDir();
    const own = faker.lorem.word();
    writeFileSync(path.join(real, 'mise.toml'), `[tasks.${own}]\nrun = "true"\n`);
    const link = path.join(createTempDir(), 'link');
    symlinkSync(real, link, 'dir');

    expect(miseTasks.collect(sourceAt(link, ['mise.toml']))).toStrictEqual({
      kind: 'resolved',
      tasks: [{ aliases: [], name: own, source: 'mise.toml' }],
    });
  });
});

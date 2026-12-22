import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { capture, execute, pipe, resolveExitCode, run, trySpawn } from '#src/core/process.js';
import { createTempDir } from '#test/helpers.js';

/*
 * Spawn the running Node binary so the tests stay cross-platform and don't
 * depend on any external tool being installed.
 */
describe.concurrent(capture, () => {
  it('resolves the trimmed stdout', async ({ expect }) => {
    const out = await capture(process.execPath, ['-e', 'process.stdout.write("  hi  ")']);

    expect(out).toBe('hi');
  });

  it('rejects on a non-zero exit', async ({ expect }) => {
    await expect(
      capture(process.execPath, ['-e', 'process.exit(3)']),
    ).rejects.toThrow('exited with code 3');
  });

  it('rejects when the command cannot be spawned', async ({ expect }) => {
    await expect(capture('gtb-no-such-binary-xyz', [])).rejects.toThrow(/./v);
  });
});

describe.concurrent(execute, () => {
  it('runs the child with the environment it\'s given', async ({ expect }) => {
    const script = 'process.stdout.write(process.env.GTB_EXECUTE_TEST ?? "unset")';

    await expect(execute(process.execPath, ['-e', script], { env: { GTB_EXECUTE_TEST: 'set' } }))
      .resolves.toHaveProperty('stdout', 'set');
  });

  /*
   * Output past one pipe chunk arrives in pieces that can split a multi-byte
   * character, which decoding each piece on its own would corrupt.
   */
  it('decodes multi-byte output that spans chunks', async ({ expect }) => {
    const count = 256 * 1024;
    const text = '€'.repeat(count);
    const script = `process.stdout.write('€'.repeat(${String(count)}))`;

    await expect(execute(process.execPath, ['-e', script]))
      .resolves.toHaveProperty('stdout', text);
  });

  /*
   * Output that is not UTF-8, sliced by the byte counts git reports, has to
   * keep one character per byte: UTF-8 decoding replaces each invalid byte
   * with a three-byte character and shifts every offset after it.
   */
  it('keeps one character per byte under latin1', async ({ expect }) => {
    const bytes = [0xFF, 0x00, 0xC3, 0x28, 0x80];
    const script = `process.stdout.write(Buffer.from(${JSON.stringify(bytes)}))`;

    const { stdout } = await execute(process.execPath, ['-e', script], {
      encoding: 'latin1',
      trim: false,
    });

    expect([...Buffer.from(stdout, 'latin1')]).toStrictEqual(bytes);
  });

  /*
   * stderr carries the child's diagnostics, which are text whatever stdout
   * holds, so they stay readable when stdout is decoded byte for byte.
   */
  it('decodes stderr as UTF-8 under a latin1 stdout', async ({ expect }) => {
    const message = `€ ${faker.lorem.word()}`;
    const script = `process.stderr.write(${JSON.stringify(message)})`;

    await expect(execute(process.execPath, ['-e', script], { encoding: 'latin1' }))
      .resolves.toHaveProperty('stderr', message);
  });

  it('keeps the streams as written when trimming is off', async ({ expect }) => {
    const script = 'process.stdout.write("  out\\n");process.stderr.write("  err\\n")';

    await expect(execute(process.execPath, ['-e', script], { trim: false }))
      .resolves.toStrictEqual({ exitCode: 0, stderr: '  err\n', stdout: '  out\n' });
  });

  /*
   * A child that exits without draining its stdin breaks the pipe under the
   * write. That is the child's outcome to report, not a crash of the caller.
   */
  it('resolves when the child exits before reading its input', async ({ expect }) => {
    const input = 'x'.repeat(4 * 1024 * 1024);

    await expect(execute(process.execPath, ['-e', 'process.exit(3)'], { input }))
      .resolves.toHaveProperty('exitCode', 3);
  });

  it('runs the child in the given directory', async ({ expect }) => {
    const cwd = createTempDir();

    const script = 'process.stdout.write(process.cwd())';

    const { stdout } = await execute(process.execPath, ['-e', script], { cwd });

    expect(realpathSync(stdout)).toBe(realpathSync(cwd));
  });

  it('writes the input to the child\'s stdin', async ({ expect }) => {
    const input = faker.lorem.sentence();

    await expect(
      execute(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input }),
    ).resolves.toHaveProperty('stdout', input);
  });

  it('resolves the trimmed streams on success', async ({ expect }) => {
    const script = 'process.stdout.write("  out  ");process.stderr.write("  err  ")';

    await expect(execute(process.execPath, ['-e', script])).resolves.toStrictEqual({
      exitCode: 0,
      stderr: 'err',
      stdout: 'out',
    });
  });

  it('resolves rather than rejecting on a non-zero exit', async ({ expect }) => {
    const script = 'process.stderr.write("boom");process.exit(3)';

    await expect(execute(process.execPath, ['-e', script])).resolves.toStrictEqual({
      exitCode: 3,
      stderr: 'boom',
      stdout: '',
    });
  });

  it('rejects when the command cannot be spawned', async ({ expect }) => {
    await expect(execute('gtb-no-such-binary-xyz', [])).rejects.toThrow(/./v);
  });

  /*
   * The input is written as soon as the child is spawned, so a spawn that
   * fails also fails the write, and only the spawn error says why.
   */
  it('rejects with the spawn error when given input', async ({ expect }) => {
    await expect(execute('gtb-no-such-binary-xyz', [], { input: faker.lorem.word() }))
      .rejects.toHaveProperty('code', 'ENOENT');
  });

  /*
   * A killed command must never look successful. Platforms differ in how they
   * report the kill (POSIX gives a signal and no code, Windows an exit code),
   * so this asserts the contract they share: not zero.
   */
  it('reports a non-zero code when the command is killed', async ({ expect }) => {
    const script = 'process.kill(process.pid, "SIGKILL")';
    const { exitCode } = await execute(process.execPath, ['-e', script]);

    expect(exitCode).not.toBe(0);
  });
});

/*
 * run and trySpawn inherit stdio, so there is no stream to read back: each
 * child reports what it observed through its exit code instead.
 */
describe.concurrent(run, () => {
  it('resolves on a zero exit', async ({ expect }) => {
    await expect(run(process.execPath, { args: ['-e', 'process.exit(0)'] }))
      .resolves.toBeUndefined();
  });

  it('rejects on a non-zero exit', async ({ expect }) => {
    await expect(run(process.execPath, { args: ['-e', 'process.exit(3)'] }))
      .rejects.toThrow('exited with code 3');
  });

  it('reports the command\'s exit code', async ({ expect }) => {
    await expect(run(process.execPath, { args: ['-e', 'process.exit(3)'] }))
      .rejects.toMatchObject({ command: process.execPath, exitCode: 3 });
  });

  it('rejects when the command cannot be spawned', async ({ expect }) => {
    await expect(run('gtb-no-such-binary-xyz'))
      .rejects.toHaveProperty('code', 'ENOENT');
  });

  it('runs the child in the given directory', async ({ expect }) => {
    const cwd = realpathSync(createTempDir());
    const actual = 'require("node:fs").realpathSync(process.cwd())';
    const script = `process.exit(${actual} === ${JSON.stringify(cwd)} ? 0 : 1)`;

    await expect(run(process.execPath, { args: ['-e', script], cwd }))
      .resolves.toBeUndefined();
  });

  it('runs the child with the given environment', async ({ expect }) => {
    const value = faker.string.alphanumeric(12);
    const script = `process.exit(process.env.GTB_RUN_TEST === ${JSON.stringify(value)} ? 0 : 1)`;

    await expect(run(process.execPath, {
      args: ['-e', script],
      env: { ...process.env, GTB_RUN_TEST: value },
    })).resolves.toBeUndefined();
  });
});

describe.concurrent(pipe, () => {
  const echo = { args: ['-e', 'process.stdin.pipe(process.stdout)'], command: process.execPath };
  const exit = (code: number) => ({
    args: ['-e', `process.stdin.resume().on("end", () => process.exit(${String(code)}))`],
    command: process.execPath,
  });

  it('feeds the producer\'s output to the consumer', async ({ expect }) => {
    const input = faker.lorem.sentence();
    const file = path.join(createTempDir(), 'received');
    const consumer = {
      args: ['-e', `process.stdin.pipe(require("fs").createWriteStream(${JSON.stringify(file)}))`],
      command: process.execPath,
    };

    await pipe(echo, consumer, { input });

    expect(readFileSync(file, 'utf8')).toBe(input);
  });

  it('rejects when the consumer exits non-zero', async ({ expect }) => {
    await expect(pipe(echo, exit(3), { input: 'x' })).rejects.toThrow('exited with code 3');
  });

  it('reports the failing command\'s exit code', async ({ expect }) => {
    await expect(pipe(echo, exit(3), { input: 'x' }))
      .rejects.toMatchObject({ command: process.execPath, exitCode: 3 });
  });

  it('rejects when the producer exits non-zero', async ({ expect }) => {
    await expect(pipe(exit(4), echo, { input: 'x' })).rejects.toThrow('exited with code 4');
  });

  it('rejects when the consumer cannot be spawned', async ({ expect }) => {
    const missing = { args: [], command: 'gtb-no-such-binary-xyz' };

    await expect(pipe(echo, missing, { input: 'x' })).rejects.toThrow(/./v);
  });
});

describe.concurrent(trySpawn, () => {
  it('resolves true on a zero exit', async ({ expect }) => {
    await expect(trySpawn(process.execPath, ['-e', 'process.exit(0)']))
      .resolves.toBe(true);
  });

  it('resolves false when the command is not found', async ({ expect }) => {
    await expect(trySpawn('gtb-no-such-binary-xyz', [])).resolves.toBe(false);
  });

  it('rejects on a non-zero exit', async ({ expect }) => {
    await expect(trySpawn(process.execPath, ['-e', 'process.exit(3)']))
      .rejects.toThrow('exited with code 3');
  });
});

describe.concurrent(resolveExitCode, () => {
  it('keeps the code of a process that exited on its own', ({ expect }) => {
    const code = faker.number.int({ max: 255, min: 1 });

    expect(resolveExitCode(code, undefined)).toBe(code);
  });

  it('reports the shell convention for a signal kill', ({ expect }) => {
    // 128 + the signal number, as `$?` would report it.
    expect(resolveExitCode(undefined, 'SIGKILL')).toBe(137);
    expect(resolveExitCode(undefined, 'SIGTERM')).toBe(143);
  });

  it('reports a failure when neither a code nor a signal is given', ({ expect }) => {
    expect(resolveExitCode(undefined, undefined)).not.toBe(0);
  });
});

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import { pipe } from '#src/core/process.js';
import {
  containerScript,
  containerWorkDir,
  imageTag,
  planContainerRun,
  treeFiles,
} from '#src/toolchains/termux/container.js';
import { createTempDir } from '#test/helpers.js';

describe.concurrent(imageTag, () => {
  it.for([
    { architecture: 'aarch64', tag: 'aarch64' },
    { architecture: 'arm64', tag: 'aarch64' },
    { architecture: 'x86_64', tag: 'x86_64' },
    { architecture: 'amd64', tag: 'x86_64' },
  ])('runs $architecture daemons on the $tag image', ({ architecture, tag }, { expect }) => {
    expect(imageTag(architecture)).toBe(tag);
  });

  it('rejects an architecture termux-docker has no image for', ({ expect }) => {
    expect(() => imageTag('riscv64')).toThrow('riscv64');
  });
});

describe.concurrent(treeFiles, () => {
  it('splits the NUL-separated listing', ({ expect }) => {
    const files = ['a.ts', 'dir/with space.md'];

    expect(treeFiles(`${files.join('\0')}\0`, () => true)).toStrictEqual(files);
  });

  /*
   * `git ls-files -c` still lists a tracked file deleted from the working
   * tree, and tar fails on a path it cannot open.
   */
  it('drops files missing from the working tree', ({ expect }) => {
    const kept = 'kept.ts';

    expect(treeFiles(`${kept}\0gone.ts\0`, file => file === kept)).toStrictEqual([kept]);
  });
});

describe.concurrent(planContainerRun, () => {
  const command = ['pnpm', 'run', 'build:ci'];

  it('runs the image for the daemon\'s architecture', ({ expect }) => {
    expect(planContainerRun({ command, tag: 'x86_64' }))
      .toContain('termux/termux-docker:x86_64');
  });

  /*
   * Started as root, the entrypoint drops to `system` through `env -i`, which
   * discards every `-e` variable. Started as `system`, it runs the command
   * directly.
   */
  it('starts as the system user', ({ expect }) => {
    const args = planContainerRun({ command, tag: 'aarch64' });

    expect(args[args.indexOf('--user') + 1]).toBe('system');
  });

  /*
   * termux-exec hooks execve inside each process, so it has to be loaded from
   * the first one for `#!/usr/bin/env` shebangs to resolve.
   */
  it('arms termux-exec from the first process', ({ expect }) => {
    expect(planContainerRun({ command, tag: 'aarch64' }))
      .toContain('LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec.so');
  });

  it('keeps stdin open for the streamed tree', ({ expect }) => {
    expect(planContainerRun({ command, tag: 'aarch64' })).toContain('-i');
  });

  it('runs the command in the work directory', ({ expect }) => {
    expect(planContainerRun({ command, tag: 'aarch64' }).slice(-command.length - 1))
      .toStrictEqual([containerWorkDir, ...command]);
  });
});

describe.skipIf(process.platform === 'win32')('containerScript', () => {
  it('runs the command in the unpacked tree', async ({ expect }) => {
    const source = createTempDir();
    const content = faker.lorem.sentence();
    writeFileSync(path.join(source, 'file.txt'), content);
    const scratch = createTempDir();
    const work = path.join(scratch, 'work');
    const out = path.join(scratch, 'out');
    const report = [
      'const fs = require("fs");',
      'fs.writeFileSync(process.argv[1], `${process.cwd()}\\n${fs.readFileSync("file.txt")}`);',
    ].join('');
    const script = ['-c', containerScript, 'gtb-termux', work];

    await pipe(
      { args: ['-c', '-f', '-', '-C', source, 'file.txt'], command: 'tar' },
      { args: [...script, process.execPath, '-e', report, out], command: 'sh' },
      { input: '' },
    );

    expect(readFileSync(out, 'utf8')).toBe(`${realpathSync(work)}\n${content}`);
  });
});

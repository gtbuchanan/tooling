import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { discoverWorkspace } from '#src/core/discovery.js';
import { capabilities } from '#src/toolchains/index.js';
import { createTempDir } from '#test/helpers.js';

describe.concurrent('discoverWorkspace — root manifest', () => {
  // A repository with no Node project runs gtb from mise
  it('reads a root with no package.json as an empty manifest', async ({ expect }) => {
    const root = createTempDir();

    const result = await discoverWorkspace({ capabilities, cwd: root });

    expect(result.root.manifest).toStrictEqual({});
  });

  // An empty manifest would drop the root's dependencies without a word
  it('rejects a root package.json it can\'t parse', async ({ expect }) => {
    const root = createTempDir();
    writeFileSync(path.join(root, 'package.json'), '{ "name": ');

    await expect(discoverWorkspace({ capabilities, cwd: root })).rejects.toThrow('JSON');
  });
});

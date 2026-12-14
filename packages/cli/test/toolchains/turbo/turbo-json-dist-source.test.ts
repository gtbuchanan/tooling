import { describe, it } from 'vitest';
import { published } from '#src/toolchains/npm/capabilities.js';
import { skills } from '#src/toolchains/skills/capabilities.js';
import { generateTurboJson } from '#src/toolchains/turbo/turbo-config.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

/*
 * Every task writing the published output directory must declare only what it
 * writes: an overlapping glob lets one task cache a file another produced and
 * replay a stale copy of it on a hit.
 */
describe.concurrent('generateTurboJson (dist/source ownership)', () => {
  it('hashes no path under the output directory in pack:npm inputs', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([published, skills]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['pack:npm']?.inputs ?? []).toStrictEqual(
      expect.not.arrayContaining([expect.stringContaining('dist/source')]),
    );
  });

  it('claims every file it writes as a pack:npm output', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([published]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['pack:npm']?.outputs).toStrictEqual(expect.arrayContaining([
      'dist/source/.npmignore',
      'dist/source/LICENSE',
      'dist/source/README.md',
      'dist/source/package.json',
    ]));
  });

  it('excludes the pack:npm-owned files from compile:ts outputs', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([published]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['compile:ts']?.outputs).toStrictEqual([
      'dist/source/**',
      '!dist/source/.npmignore',
      '!dist/source/LICENSE',
      '!dist/source/README.md',
      '!dist/source/package.json',
    ]);
  });

  it('excludes the compile:skills subtree from compile:ts outputs', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([published, skills]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['compile:ts']?.outputs).toContain('!dist/source/skills/**');
  });
});

import { describe, it } from 'vitest';
import { leaves } from '#src/toolchains/index.js';
import { pklPackage, pklSource } from '#src/toolchains/pkl/capabilities.js';
import { generatePackageScripts, generateTurboJson } from '#src/toolchains/turbo/turbo-config.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

describe.concurrent('generateTurboJson (pkl)', () => {
  it('emits pkl leaves folded into the typecheck and pack aggregates', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([pklPackage, pklSource]) }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks['typecheck:pkl']).toStrictEqual({
      inputs: ['*.pkl', 'PklProject'],
      outputs: [],
    });
    expect(result.tasks['pack:pkl']).toStrictEqual({
      dependsOn: ['typecheck:pkl'],
      inputs: ['*.pkl', 'PklProject', 'package.json'],
      outputs: ['dist/packages/pkl/**'],
    });
    expect(result.tasks['typecheck']?.dependsOn).toContain('typecheck:pkl');
    expect(result.tasks['pack']?.dependsOn).toContain('pack:pkl');
  });

  it('omits pkl tasks when no package ships Pkl source', ({ expect }) => {
    const discovery = makeDiscovery([makePackage()]);
    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('typecheck:pkl');
    expect(result.tasks).not.toHaveProperty('pack:pkl');
  });

  it('typechecks but does not pack an internal Pkl package (no package block)', ({ expect }) => {
    const discovery = makeDiscovery([makePackage({ capabilities: new Set([pklSource]) })]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).toHaveProperty('typecheck:pkl');
    expect(result.tasks).not.toHaveProperty('pack:pkl');
    expect(result.tasks['typecheck']?.dependsOn).toContain('typecheck:pkl');
    expect(result.tasks).not.toHaveProperty('pack');
  });
});

describe.concurrent(generatePackageScripts, () => {
  it('generates pkl scripts for Pkl packages', ({ expect }) => {
    const caps = makePackage({ capabilities: new Set([pklSource, pklPackage]) });

    const result = generatePackageScripts(leaves, caps, { kind: 'path' });

    expect(result).toHaveProperty('typecheck:pkl', 'gtb task typecheck:pkl');
    expect(result).toHaveProperty('pack:pkl', 'gtb task pack:pkl');
  });

  it('omits pack:pkl for an internal Pkl package (no package block)', ({ expect }) => {
    const caps = makePackage({ capabilities: new Set([pklSource]) });

    const result = generatePackageScripts(leaves, caps, { kind: 'path' });

    expect(result).toHaveProperty('typecheck:pkl', 'gtb task typecheck:pkl');
    expect(result).not.toHaveProperty('pack:pkl');
  });
});

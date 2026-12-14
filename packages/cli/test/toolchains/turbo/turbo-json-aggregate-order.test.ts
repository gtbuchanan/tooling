import { describe, it } from 'vitest';
import { published } from '#src/toolchains/npm/capabilities.js';
import { pklPackage, pklSource } from '#src/toolchains/pkl/capabilities.js';
import { skills } from '#src/toolchains/skills/capabilities.js';
import { generateTurboJson } from '#src/toolchains/turbo/turbo-config.js';
import { typescript, typescriptSources } from '#src/toolchains/typescript/capabilities.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

describe.concurrent('generateTurboJson — aggregate member order', () => {
  it('lists package members by name', ({ expect }) => {
    const discovery = makeDiscovery(
      [makePackage({
        capabilities: new Set([pklPackage, pklSource, typescript, published, skills]),
      })],
      { capabilities: new Set([typescriptSources, skills]), isMonorepo: true },
    );

    const { tasks } = generateTurboJson(turboContext(discovery));

    expect(tasks['typecheck']?.dependsOn).toStrictEqual(['typecheck:pkl', 'typecheck:ts']);
    expect(tasks['compile']?.dependsOn).toStrictEqual(['compile:skills', 'compile:ts']);
  });
});

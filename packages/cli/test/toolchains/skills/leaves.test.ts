import { describe, it } from 'vitest';
import { published } from '#src/toolchains/npm/capabilities.js';
import { skills } from '#src/toolchains/skills/capabilities.js';
import { generateTurboJson } from '#src/toolchains/turbo/config.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';
import { turboContext } from '#test/turbo-context.js';

describe.concurrent(generateTurboJson, () => {
  it('omits compile:skills when no published package has skills', ({ expect }) => {
    const discovery = makeDiscovery([
      makePackage({ capabilities: new Set([published]), dir: '/fake/published' }),
      makePackage({ capabilities: new Set([skills]), dir: '/fake/skilled' }),
    ]);

    const result = generateTurboJson(turboContext(discovery));

    expect(result.tasks).not.toHaveProperty('compile:skills');
    expect(result.tasks['pack:npm']?.dependsOn).toStrictEqual(['compile:ts']);
    expect(result.tasks['compile']?.dependsOn).toStrictEqual(['compile:ts']);
  });
});

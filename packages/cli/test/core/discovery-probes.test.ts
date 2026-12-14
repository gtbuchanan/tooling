import { writeFileSync } from 'node:fs';
import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import * as v from 'valibot';
import { describe, it } from 'vitest';
import { discoverWorkspace } from '#src/core/discovery.js';
import type { Probe, ProbeSource } from '#src/core/probe.js';
import { createTempDir, writeJson } from '#test/helpers.js';

const recordingProbe = (): Probe<ProbeSource> => ({
  collect: source => source,
  name: build.packageName(),
  schema: v.custom<ProbeSource>(() => true),
});

describe.concurrent('discoverWorkspace probes', () => {
  it('hands each probe the mise files present at the root', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { name: build.scopedPackageName() });
    writeFileSync(path.join(root, 'mise.toml'), '');
    const probe = recordingProbe();

    const result = await discoverWorkspace({ capabilities: [], cwd: root, probes: [probe] });

    expect(result.root.probes.get(probe)).toHaveProperty('miseFiles', ['mise.toml']);
  });
});

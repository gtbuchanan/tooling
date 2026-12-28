import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { resolveHostedRepository } from '#src/core/repository.js';
import { createTempDir, writeJson } from '#test/helpers.js';

// A gist URL parses as a hosted repository with no user.
const ownerlessUrl = 'https://gist.github.com/0123456789abcdef';

describe(resolveHostedRepository, () => {
  it('passes over a homepage that names no owner for repository.url', ({ expect }) => {
    const root = createTempDir();
    const url = build.gitHubRepoUrl();
    writeJson(root, 'package.json', {
      homepage: ownerlessUrl,
      name: build.packageName(),
      repository: { type: 'git', url: `${url}.git` },
    });
    const [owner, project] = url.replace('https://github.com/', '').split('/', 2);

    expect(resolveHostedRepository(root)).toStrictEqual({ domain: 'github.com', owner, project });
  });

  it('throws when no URL names an owner', ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { homepage: ownerlessUrl, name: build.packageName() });

    expect(() => resolveHostedRepository(root)).toThrow(/homepage or repository\.url/v);
  });
});

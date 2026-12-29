import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { interpretCargoMetadata } from '#src/toolchains/rust/metadata.js';
import { crateDir, exited, metadataOutput } from '#test/toolchains/rust/metadata-output.js';

describe.concurrent('a crate\'s binary archives', () => {
  it('reads a crate without binary archives as having none', ({ expect }) => {
    const output = metadataOutput({
      members: [{ metadata: { other: true }, name: build.packageName() }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'archive'], { kind: 'none' });
  });

  it('archives every binary target where the crate names none', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: {} } },
        name,
        targets: [{ kind: ['bin'], name: 'zeta' }, { kind: ['bin'], name: 'alpha' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { bins: ['alpha', 'zeta'], include: [], kind: 'archived' },
    );
  });

  it('archives only the binaries the crate names', ({ expect }) => {
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { bins: ['zeta'] } } },
        name: build.packageName(),
        targets: [{ kind: ['bin'], name: 'zeta' }, { kind: ['bin'], name: 'alpha' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'archive', 'bins'], ['zeta']);
  });

  it('resolves each included file against the crate\'s directory', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { include: ['docs/a.json'] } } },
        name,
        targets: [{ kind: ['bin'], name }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive', 'include'],
      [{ name: 'docs/a.json', source: path.join(crateDir(name), 'docs/a.json') }],
    );
  });

  it('rejects a named binary the crate does not build', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { bins: ['missing'] } } },
        name,
        targets: [{ kind: ['bin'], name }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { kind: 'invalid', message: `${name}: binaries names missing, which is no [[bin]] target` },
    );
  });

  it('rejects binary archives for a crate with no binary target', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{ metadata: { gtb: { binaries: {} } }, name }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { kind: 'invalid', message: `${name}: binaries has no [[bin]] target to archive` },
    );
  });

  it.for(['../outside.json', '/abs/file.json'])(
    'rejects an included file outside the crate, as %s',
    (include, { expect }) => {
      const name = build.packageName();
      const output = metadataOutput({
        members: [{
          metadata: { gtb: { binaries: { include: [include] } } },
          name,
          targets: [{ kind: ['bin'], name }],
        }],
      });

      expect(interpretCargoMetadata(exited(output))).toHaveProperty(
        ['crates', 0, 'archive'],
        { kind: 'invalid', message: `${name}: binaries includes ${include}, outside the crate` },
      );
    },
  );

  // Windows reads either as a path of its own, which can leave the crate
  it.for(['..\\outside.json', 'docs\\a.json', 'C:outside.json'])(
    'rejects an included file not written as a /-separated relative path, as %s',
    (include, { expect }) => {
      const name = build.packageName();
      const output = metadataOutput({
        members: [{
          metadata: { gtb: { binaries: { include: [include] } } },
          name,
          targets: [{ kind: ['bin'], name }],
        }],
      });

      expect(interpretCargoMetadata(exited(output))).toHaveProperty(
        ['crates', 0, 'archive'],
        {
          kind: 'invalid',
          message: `${name}: binaries includes ${include}, which takes / separators and no drive`,
        },
      );
    },
  );

  it('rejects binary archives gtb cannot read', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{ metadata: { gtb: { binaries: { bins: 'one' } } }, name }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      {
        kind: 'invalid',
        message: `${name}: [package.metadata.gtb.binaries] takes bins and include ` +
          'as lists of strings',
      },
    );
  });
});

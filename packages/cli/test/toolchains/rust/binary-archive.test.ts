import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import { interpretCargoMetadata } from '#src/toolchains/rust/metadata.js';
import {
  type Target,
  crateDir,
  exited,
  metadataOutput,
} from '#test/toolchains/rust/metadata-output.js';

/*
 * Metadata for a crate building `tool` and `targets`, whose binaries table
 * generates `generate`
 */
const generating = (
  name: string,
  generate: readonly unknown[],
  table: Readonly<Record<string, unknown>> = {},
  targets: readonly Target[] = [],
): string => metadataOutput({
  members: [{
    metadata: { gtb: { binaries: { targets: [linux], ...table, generate } } },
    name,
    targets: [{ kind: ['bin'], name: 'tool' }, ...targets],
  }],
});

const linux = 'x86_64-unknown-linux-gnu';

describe.concurrent('a crate\'s binary archives', () => {
  it('reads the targets a crate archives for, sorted once each', ({ expect }) => {
    const output = metadataOutput({
      members: [{
        metadata: {
          gtb: {
            binaries: {
              targets: ['x86_64-apple-darwin', 'aarch64-apple-darwin', 'x86_64-apple-darwin'],
            },
          },
        },
        name: build.packageName(),
        targets: [{ kind: ['bin'], name: 'tool' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive', 'targets'],
      ['aarch64-apple-darwin', 'x86_64-apple-darwin'],
    );
  });

  it('rejects binary archives declaring no targets', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { targets: [] } } },
        name,
        targets: [{ kind: ['bin'], name: 'tool' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { kind: 'invalid', message: `${name}: binaries declares no targets to archive for` },
    );
  });

  // Each target names a turbo task and an archive, whose names a space or separator breaks
  it('rejects a target no task can be named for', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { targets: ['x86_64 linux'] } } },
        name,
        targets: [{ kind: ['bin'], name: 'tool' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      {
        kind: 'invalid',
        message: `${name}: binaries declares target x86_64 linux, which takes letters, ` +
          'digits, _, . and - alone',
      },
    );
  });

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
        metadata: { gtb: { binaries: { targets: [linux] } } },
        name,
        targets: [{ kind: ['bin'], name: 'zeta' }, { kind: ['bin'], name: 'alpha' }],
      }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { bins: ['alpha', 'zeta'], generate: [], include: [], kind: 'archived', targets: [linux] },
    );
  });

  it('archives only the binaries the crate names', ({ expect }) => {
    const output = metadataOutput({
      members: [{
        metadata: { gtb: { binaries: { bins: ['zeta'], targets: [linux] } } },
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
        metadata: { gtb: { binaries: { include: ['docs/a.json'], targets: [linux] } } },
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

  it('reads each generated file\'s binary, arguments and files', ({ expect }) => {
    const name = build.packageName();
    const output = generating(name, [{ artifacts: ['tool.json'], build: ['tool', 'manifest'] }]);

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive', 'generate'],
      [{ args: ['manifest'], artifacts: ['tool.json'], bin: 'tool' }],
    );
  });

  // The command would otherwise run anything on the runner's PATH
  // A program the archive's users don't need, such as a manifest printer, stays out of it
  it('generates files with a [[bin]] target the archive leaves out', ({ expect }) => {
    const output = generating(
      build.packageName(),
      [{ artifacts: ['a.json'], build: ['tool-manifest'] }],
      { bins: ['tool'] },
      [{ kind: ['bin'], name: 'tool-manifest' }],
    );

    expect(interpretCargoMetadata(exited(output)))
      .toHaveProperty(['crates', 0, 'archive', 'generate', 0, 'bin'], 'tool-manifest');
  });

  it('rejects a generated file whose command is no target of the crate', ({ expect }) => {
    const name = build.packageName();
    const output = generating(name, [{ artifacts: ['a.json'], build: ['sh', '-c', 'x'] }]);

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      {
        kind: 'invalid',
        message: `${name}: binaries generates with sh, which is no [[bin]] target`,
      },
    );
  });

  it.for([
    { artifacts: [], build: ['tool'] },
    { artifacts: ['a.json'], build: [] },
  ])('rejects a generated file without a command or a file, as %j', (entry, { expect }) => {
    const output = generating(build.packageName(), [entry]);

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive', 'kind'],
      'invalid',
    );
  });

  it.for(['', 'docs/a.json', 'a\\b.json', 'C:a.json', '.', '..'])(
    'rejects a generated file that is no plain file name, as %s',
    (artifact, { expect }) => {
      const name = build.packageName();
      const output = generating(name, [{ artifacts: [artifact], build: ['tool'] }]);

      expect(interpretCargoMetadata(exited(output))).toHaveProperty(
        ['crates', 0, 'archive'],
        {
          kind: 'invalid',
          message: `${name}: binaries generates ${artifact}, which is no plain file name`,
        },
      );
    },
  );

  // A collision would have one file overwrite another in the archive
  it.for([
    { artifact: 'tool', case: 'a binary' },
    { artifact: 'tool.exe', case: 'a binary on Windows' },
    { artifact: 'notes.txt', case: 'an included file' },
    { artifact: 'a.json', case: 'another generated file' },
    // Windows and macOS runners write the scratch directory case-insensitively
    { artifact: 'TOOL', case: 'a binary in another case' },
    { artifact: 'Tool.EXE', case: 'a binary on Windows in another case' },
    { artifact: 'NOTES.txt', case: 'an included file in another case' },
    { artifact: 'A.json', case: 'another generated file in another case' },
  ])('rejects a generated file named as $case', ({ artifact }, { expect }) => {
    const name = build.packageName();
    const output = generating(
      name,
      [{ artifacts: ['a.json'], build: ['tool'] }, { artifacts: [artifact], build: ['tool'] }],
      { include: ['notes.txt'] },
    );

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { kind: 'invalid', message: `${name}: binaries packs ${artifact} twice` },
    );
  });

  // The archive holds both under the one path the included file normalizes to
  it('rejects a generated file named as an included file written another way', (
    { expect },
  ) => {
    const name = build.packageName();
    const output = generating(
      name,
      [{ artifacts: ['notes.txt'], build: ['tool'] }],
      { include: ['./notes.txt'] },
    );

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      { kind: 'invalid', message: `${name}: binaries packs notes.txt twice` },
    );
  });

  it('rejects binary archives gtb cannot read', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({
      members: [{ metadata: { gtb: { binaries: { bins: 'one' } } }, name }],
    });

    expect(interpretCargoMetadata(exited(output))).toHaveProperty(
      ['crates', 0, 'archive'],
      {
        kind: 'invalid',
        message: `${name}: [package.metadata.gtb.binaries] takes bins, include ` +
          'and targets as lists of strings, and generate as tables of build and ' +
          'artifacts lists, neither empty',
      },
    );
  });
});

import path from 'node:path';
import * as build from '@gtbuchanan/test-utils/builders';
import { describe, it } from 'vitest';
import {
  executePublishCrates,
  indexPath,
  readPublishableCrates,
} from '#src/release/crate-release.js';
import { captureLogger, createTempDir, writeJson } from '#test/helpers.js';
import {
  createCargoRoot,
  defaultRoot,
  metadataOutput,
  publishCalls,
  stubCrateDeps,
} from '#test/release/crate-fixtures.js';

// The arguments gtb's one `cargo publish` run takes for these crates
const publishArgs = (...names: readonly string[]): readonly string[] => [
  'publish',
  '--locked',
  '--no-verify',
  '--registry',
  'crates-io',
  ...names.map(name => `--package=${name}`),
];

describe.concurrent(indexPath, () => {
  it.for([
    ['a', '1/a'],
    ['ab', '2/ab'],
    ['abc', '3/a/abc'],
    ['serde', 'se/rd/serde'],
  ] as const)('places %s at %s', ([name, expected], { expect }) => {
    expect(indexPath(name)).toBe(expected);
  });

  it('lowercases the name', ({ expect }) => {
    expect(indexPath('Serde')).toBe('se/rd/serde');
  });
});

describe.concurrent(readPublishableCrates, () => {
  it('reads a member crate\'s name and version', ({ expect }) => {
    const name = build.packageName();
    const version = build.semverVersion();

    expect(readPublishableCrates(metadataOutput({ members: [{ name, version }] })).publishable)
      .toStrictEqual([{
        archive: { kind: 'none' },
        dir: path.join(defaultRoot, 'crates', name),
        name,
        version,
      }]);
  });

  it('leaves out a crate declaring publish = false', ({ expect }) => {
    const output = metadataOutput({ members: [{ name: build.packageName(), publish: [] }] });

    expect(readPublishableCrates(output).publishable).toStrictEqual([]);
  });

  it('leaves out a crate restricted to other registries', ({ expect }) => {
    const output = metadataOutput({
      members: [{ name: build.packageName(), publish: ['internal'] }],
    });

    expect(readPublishableCrates(output).publishable).toStrictEqual([]);
  });

  it('lists a crate declaring publish = false as no restriction', ({ expect }) => {
    const output = metadataOutput({ members: [{ name: build.packageName(), publish: [] }] });

    expect(readPublishableCrates(output).restricted).toStrictEqual([]);
  });

  it('keeps a crate whose registries include crates.io', ({ expect }) => {
    const name = build.packageName();
    const output = metadataOutput({ members: [{ name, publish: ['crates-io', 'internal'] }] });

    expect(readPublishableCrates(output).publishable.map(crate => crate.name))
      .toStrictEqual([name]);
  });

  it('leaves out a package that is not a workspace member', ({ expect }) => {
    const output = metadataOutput({ members: [], others: [{ name: build.packageName() }] });

    expect(readPublishableCrates(output).publishable).toStrictEqual([]);
  });

  it('throws on output it cannot read', ({ expect }) => {
    expect(() => readPublishableCrates('not json')).toThrow(/cargo metadata/v);
  });

  // A crate releasing no archives it ships would be published without them
  it('throws on output whose binary archive tables it cannot read', ({ expect }) => {
    const output = metadataOutput({ members: [{ name: build.packageName() }] })
      .replace('"targets":[],', '');

    expect(() => readPublishableCrates(output)).toThrow(/cargo metadata/v);
  });
});

describe.concurrent(executePublishCrates, () => {
  it('publishes a crate whose version crates.io lacks', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: ['0.0.1'] },
      members: [{ name, version: '0.1.0' }],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub).map(call => call.args))
      .toStrictEqual([publishArgs(name)]);
  });

  it('publishes a crate crates.io has never seen', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), { members: [{ name }] });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub).map(call => call.args))
      .toStrictEqual([publishArgs(name)]);
  });

  it('publishes only the crates crates.io lacks, in one cargo run', async ({ expect }) => {
    const [released, first, second] = [
      build.packageName(),
      build.packageName(),
      build.packageName(),
    ];
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [released]: ['0.1.0'] },
      members: [{ name: first }, { name: released }, { name: second }],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub).map(call => call.args)).toStrictEqual([
      publishArgs(first, second),
    ]);
  });

  it('skips cargo publish when crates.io has every version', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: ['0.1.0'] },
      members: [{ name }],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub)).toStrictEqual([]);
  });

  it('reads each crate from crates.io\'s sparse index', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), { members: [{ name: 'serde' }] });

    await executePublishCrates(stub.deps);

    expect(stub.fetched()).toStrictEqual(['https://index.crates.io/se/rd/serde']);
  });

  it('creates a <crate>@<version> GitHub release for each crate', async ({ expect }) => {
    const name = build.packageName();
    const version = build.semverVersion();
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [name]: [version] },
      members: [{ name, version }],
    });

    await executePublishCrates(stub.deps);

    expect(stub.published().map(({ tag }) => tag)).toStrictEqual([`${name}@${version}`]);
  });

  it('throws without publishing when the index answers an error', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      indexStatus: 503,
      members: [{ name: build.packageName() }],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/503/v);
    expect(publishCalls(stub)).toStrictEqual([]);
  });

  it('throws without releasing when cargo publish fails', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: build.packageName() }],
      publishExit: 101,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/publish failed/v);
    expect(stub.published()).toStrictEqual([]);
  });

  it('releases the crates crates.io has when cargo publish fails', async ({ expect }) => {
    const [released, failing] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      indexed: { [released]: ['0.1.0'] },
      members: [{ name: released }, { name: failing }],
      publishExit: 101,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/publish failed/v);
    expect(stub.published().map(({ tag }) => tag)).toStrictEqual([`${released}@0.1.0`]);
  });

  it('publishes the rest when cargo reports a crate already exists', async ({ expect }) => {
    const [stale, fresh] = [build.packageName(), build.packageName()];
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: stale }, { name: fresh }],
      publishFailures: [`error: crate ${stale}@0.1.0 already exists on crates.io index`],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub).map(call => call.args)).toStrictEqual([
      publishArgs(stale, fresh),
      publishArgs(fresh),
    ]);
  });

  it('publishes the rest when crates.io rejects a crate as uploaded', async ({ expect }) => {
    const [stale, fresh] = [build.packageName(), build.packageName()];
    // What cargo prints when a stale index let it upload a version crates.io already holds
    const rejection = `error: failed to publish ${stale} v0.1.0 to registry at https://crates.io\n\n` +
      'Caused by:\n  the remote server responded with an error (status 400 Bad Request): ' +
      'crate version `0.1.0` is already uploaded';
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: stale }, { name: fresh }],
      publishFailures: [rejection],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub).map(call => call.args).at(-1))
      .toStrictEqual(publishArgs(fresh));
  });

  it('throws when crates.io rejects an upload for another reason', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name }],
      publishFailures: [`error: failed to publish ${name} v0.1.0 to registry at https://crates.io`],
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/failed to publish/v);
  });

  it('releases a crate cargo reports already exists', async ({ expect }) => {
    const name = build.packageName();
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name }],
      publishFailures: [`error: crate ${name}@0.1.0 already exists on crates.io index`],
    });

    await executePublishCrates(stub.deps);

    expect(stub.published().map(({ tag }) => tag)).toStrictEqual([`${name}@0.1.0`]);
  });

  it('throws when cargo metadata fails', async ({ expect }) => {
    const stub = stubCrateDeps(createCargoRoot(), {
      members: [{ name: build.packageName() }],
      metadataExit: 101,
    });

    await expect(executePublishCrates(stub.deps)).rejects.toThrow(/metadata failed/v);
  });

  it('no-ops without a Cargo workspace', async ({ expect }) => {
    const root = createTempDir();
    writeJson(root, 'package.json', { name: build.packageName(), private: true });
    const captured = captureLogger();
    const stub = stubCrateDeps(root, { logger: captured.logger, members: [] });

    await executePublishCrates(stub.deps);

    expect(stub.cargoCalls()).toStrictEqual([]);
    expect(captured.out()).toContain('no Cargo workspace to publish');
  });

  it('logs a crate restricted to other registries as kept off crates.io', async ({ expect }) => {
    const name = build.packageName();
    const captured = captureLogger();
    const stub = stubCrateDeps(createCargoRoot(), {
      logger: captured.logger,
      members: [{ name, publish: ['internal'] }],
    });

    await executePublishCrates(stub.deps);

    expect(captured.out()).toContain(`${name} publishes only to internal — skipping crates.io`);
  });

  it('no-ops when no crate is publishable', async ({ expect }) => {
    const captured = captureLogger();
    const stub = stubCrateDeps(createCargoRoot(), {
      logger: captured.logger,
      members: [{ name: build.packageName(), publish: [] }],
    });

    await executePublishCrates(stub.deps);

    expect(publishCalls(stub)).toStrictEqual([]);
    expect(captured.out()).toContain('no publishable crates');
  });
});

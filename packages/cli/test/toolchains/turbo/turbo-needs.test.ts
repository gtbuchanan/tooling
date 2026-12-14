import { faker } from '@faker-js/faker';
import { describe, it } from 'vitest';
import type { Need } from '#src/tasks/needs.js';
import { turboDependsOn } from '#src/toolchains/turbo/turbo-needs.js';
import { makeDiscovery, makePackage } from '#test/helpers.js';

const withoutCodegen = () => makeDiscovery([makePackage()]);

const withCodegen = () =>
  makeDiscovery([makePackage({ generateScripts: [`generate:${faker.lorem.word()}`] })]);

const taskName = (): string => `${faker.lorem.word()}:${faker.lorem.word()}`;

describe.concurrent(turboDependsOn, () => {
  it('renders own codegen in a package as generate', ({ expect }) => {
    const needs: Need[] = [{ kind: 'codegen', scope: 'self' }];

    expect(turboDependsOn(needs, 'package', withCodegen())).toStrictEqual(['generate']);
  });

  it('renders own codegen at the root as nothing', ({ expect }) => {
    const needs: Need[] = [{ kind: 'codegen', scope: 'self' }];

    expect(turboDependsOn(needs, 'root', withCodegen())).toStrictEqual([]);
  });

  it('renders dependencies\' codegen as ^generate', ({ expect }) => {
    const needs: Need[] = [{ kind: 'codegen', scope: 'dependencies' }];

    expect(turboDependsOn(needs, 'root', withCodegen())).toStrictEqual(['^generate']);
  });

  it('renders codegen as nothing in a workspace without generate scripts', ({ expect }) => {
    const needs: Need[] = [
      { kind: 'codegen', scope: 'self' },
      { kind: 'codegen', scope: 'dependencies' },
    ];

    expect(turboDependsOn(needs, 'package', withoutCodegen())).toStrictEqual([]);
  });

  it('renders dependency sources in a package as transit', ({ expect }) => {
    const needs: Need[] = [{ kind: 'dependency-sources' }];

    expect(turboDependsOn(needs, 'package', withoutCodegen())).toStrictEqual(['transit']);
  });

  it('renders dependency sources at the root as ^transit', ({ expect }) => {
    const needs: Need[] = [{ kind: 'dependency-sources' }];

    expect(turboDependsOn(needs, 'root', withoutCodegen())).toStrictEqual(['^transit']);
  });

  it('renders a task in the same package by name', ({ expect }) => {
    const name = taskName();
    const needs: Need[] = [{ kind: 'task', name, scope: 'self' }];

    expect(turboDependsOn(needs, 'package', withoutCodegen())).toStrictEqual([name]);
  });

  it('renders a task at the root by its root key', ({ expect }) => {
    const name = taskName();
    const needs: Need[] = [{ kind: 'task', name, scope: 'self' }];

    expect(turboDependsOn(needs, 'root', withoutCodegen())).toStrictEqual([`//#${name}`]);
  });

  it('renders a task in dependencies as a topological edge', ({ expect }) => {
    const name = taskName();
    const needs: Need[] = [{ kind: 'task', name, scope: 'dependencies' }];

    expect(turboDependsOn(needs, 'package', withoutCodegen())).toStrictEqual([`^${name}`]);
  });

  it('keeps the needs in the order given', ({ expect }) => {
    const name = taskName();
    const needs: Need[] = [
      { kind: 'dependency-sources' },
      { kind: 'task', name, scope: 'dependencies' },
      { kind: 'codegen', scope: 'self' },
    ];

    expect(turboDependsOn(needs, 'package', withCodegen()))
      .toStrictEqual(['transit', `^${name}`, 'generate']);
  });
});

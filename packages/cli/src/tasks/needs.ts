/**
 * Whose task an edge reaches, relative to the package running the leaf: the
 * package itself, or each of its workspace dependencies.
 */
export type NeedScope = 'dependencies' | 'self';

/**
 * Something a leaf needs before it runs, stated in workspace terms so each
 * runner can render it its own way.
 */
export type Need =
  /**
   * The author's `generate:*` scripts have run, in the scope's packages.
   */
  | { readonly kind: 'codegen'; readonly scope: NeedScope }
  /**
   * A change to any workspace dependency's files makes the leaf stale, though
   * it runs nothing there.
   */
  | { readonly kind: 'dependency-sources' }
  /**
   * The named leaf or aggregate has run, in the scope's packages.
   */
  | { readonly kind: 'task'; readonly name: string; readonly scope: NeedScope };

/**
 * What a task reading its own package's sources and its dependencies' needs.
 * Generated files are usually gitignored, so an import of a dependency's
 * generated module races the codegen writing it unless ordered, and an edit
 * to any dependency's sources makes the task stale.
 */
export const sourceNeeds: readonly Need[] = [
  { kind: 'codegen', scope: 'self' },
  { kind: 'codegen', scope: 'dependencies' },
  { kind: 'dependency-sources' },
];

/**
 * Where a leaf runs: in a package, or at a monorepo root as a task of its own.
 */
export type LeafSite = 'package' | 'root';

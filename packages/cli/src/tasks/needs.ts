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
 * Where a leaf runs: in a package, or at a monorepo root as a task of its own.
 */
export type LeafSite = 'package' | 'root';

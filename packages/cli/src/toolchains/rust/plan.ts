import type { Finding, PlanContext } from '#src/tasks/toolchain.js';
import { cargoWorkspace } from '#src/toolchains/rust/capabilities.js';
import { isTurboBuild } from '#src/toolchains/turbo/capabilities.js';

/**
 * Flags each package holding a `test` script where gtb builds the workspace
 * with turbo and its root is a Cargo workspace.
 *
 * `check` waits on `test` so that turbo runs `cargo test` in each crate,
 * and `test` is a global name, so a JavaScript package's own `test` script
 * joins `check` too: without the edges gtb's own test leaves carry, so it
 * replays a stale pass after a dependency changes or runs before it is
 * built, and a bare `vitest` would hang `check` in watch mode. Renaming the
 * script is the author's call, so each is a problem rather than a write.
 */
export const planTestScripts = ({ discovery, ignored }: PlanContext): readonly Finding[] =>
  (isTurboBuild(discovery) && discovery.root.capabilities.has(cargoWorkspace) &&
    !ignored.has('test')
    ? discovery.packages
        .filter(pkg => Object.hasOwn(pkg.manifest.scripts ?? {}, 'test'))
        .map((pkg): Finding => ({
          kind: 'problem',
          message: `${pkg.dir}: 'test' script would run under check beside cargo test ` +
            '— rename it, or run its tests through a gtb leaf',
        }))
    : []);

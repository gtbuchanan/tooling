---
'@gtbuchanan/cli': major
---

Keep a monorepo root's tasks out of each package's aggregates

The `lint`, `typecheck` and `build` aggregates no longer list the root's own
`//#lint:eslint`, `//#typecheck:ts` and `//#deploy:skills`. Turbo applied those
definitions to every package, so any root file changed the hash of every
package's `lint`, `check` and `build`, and a root lint failure failed every
package's build. The root's tasks now roll up through `//#lint`,
`//#typecheck`, `//#check`, `//#build:ci` and `//#build`, which an unfiltered
`gtb turbo run check` still reaches and a filtered run no longer waits on.

A root carrying one of these aggregates can't keep a script of the same name,
since turbo would run it as the aggregate's command and an alias would re-enter
turbo. `gtb sync` stops generating the `check`, `build:ci` and `build` aliases
there and deletes the ones it generated before, and `gtb verify` fails while a
hand-written script under one of these names remains. After upgrading, run
`gtb sync`, then `gtb turbo run check` (or `build`, `build:ci`) in place of
`pnpm check`.

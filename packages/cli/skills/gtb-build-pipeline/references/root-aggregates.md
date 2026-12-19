# Root aggregates

## Root leaves stay out of package aggregates

Turbo applies an aggregate's definition, such as `lint`, to every package. A
root leaf listed there (`//#lint:eslint`) becomes a dependency of each
package's `lint`, and through it of each package's `check` and `build`. The
root leaf hashes every root file outside the package globs, so an edit to any
of them changes the hash of every package's `lint`, `check` and `build`, even a
package whose own files and dependencies are untouched. A task hanging off a
package's `build` then re-runs on unrelated edits, and a root lint failure
fails every package's build.

So a monorepo root's leaves roll up through `//#` aggregates of their own:

- `//#lint` and `//#typecheck` over the root's lint and type-check leaves
- `//#check` over those two and `//#test:bats:fast`
- `//#build:ci` and `//#build` over `//#check`, with `//#build` also running
  `//#deploy:skills`

`turbo run check` with no filter runs `//#check` beside the packages' `check`.
`--filter=<pkg>` leaves the root out, and no package task depends on a root
one. Turbo runs a root aggregate without a root script of its name.

## Aliases re-enter turbo

A root script named for a task the root runs is that task's command. An alias
such as `"check": "gtb turbo run check"` therefore re-invokes turbo from inside
the run, and turbo aborts with its
[`recursive_turbo_invocations`](https://turborepo.dev/messages/recursive-turbo-invocations)
guard. This applies to every aggregate in a single-package repo, whose root is
the package, and to the aggregates a monorepo root carries as `//#` tasks.

The loop is real, not a heuristic false positive, so no rewrite of the alias
escapes it:

- Dispatching to the leaf tasks (`gtb turbo run typecheck:ts lint:eslint`)
  trips the same guard.
- A `command` on the `//#` task doesn't lift it: turbo reads the script text.
- A turbo-free alias would run _in addition to_ the aggregate's dependencies.

Any other script under one of these names would run in place of the aggregate,
which is why `gtb verify` reports a root `lint` or `typecheck` script too. The
leaf scripts are unaffected: they call `gtb task <name>` and never turbo.

## Root type-checking keys on sources

Sync writes a root `tsconfig.json` at every workspace root, so its presence
says nothing about whether there is anything to check, and a config whose
`include` matches no file is an error to tsc (`TS18003`), not a no-op. So
`//#typecheck:ts` is emitted only when the root holds a TypeScript file that
`include` reaches: a root-level `*.ts`, or one nested under `bin/`, `scripts/`,
`src/`, `test/` or `e2e/`.

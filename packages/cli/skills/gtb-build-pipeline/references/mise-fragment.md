# The generated mise fragment

## How the mise fragment loads

mise loads every file in `.config/mise/conf.d/` beside the repo's own config
with no `include`, so sync owns `gtb.toml` without touching the hand-authored
config, and a key the repo sets itself still takes precedence. `gtb verify`
asserts the file is current. hk's part needs an `hk.pkl` or `.config/hk.pkl`.
mise runs every file's hooks: drop a repo's own `hk install`. A repo upgrading
from an older gtb deletes its root `mise.tasks.toml` and the `includes` entry
loading it, whose tasks override the generated ones; verify reports the
leftover.

## Turbo's aggregates as mise tasks

In a turbo build, the fragment carries `build`, `build:ci`, `check`, `test:e2e`
and `test:slow` wherever turbo declares them, each running `gtb turbo run` on
its namesake, so `mise run check` works with no script of its own. `check`
runs turbo's alone, without hk, which the git hooks and CI's Pre-Commit job
already run.

mise ranks the fragment above a repo's file tasks (`mise-tasks/` and the like)
and below its `mise.toml`, so a generated task would silently replace a file
task of the same name. Sync therefore lists the repo's own tasks with
`mise tasks`, gtb's fragment ignored, and generates no aggregate under a name
or alias the repo defines anywhere. A machine's own `*.local.toml` doesn't count, and
`MISE_ENV` is unset, so neither a local override nor an env-specific config can
make the committed fragment differ between machines. A repo wanting its own `check`, one adding `hk:all`
say, defines it and gtb steps aside. Where mise runs but can't list the tasks,
sync generates no aggregates and verify reports why, since any of them might
shadow a task it couldn't see. On a machine without mise, sync and verify leave
the fragment alone: nothing there can compute it, and CI, which installs mise,
checks it.

## The repository's own tasks in the mise aggregates

Each aggregate also runs the repo's own mise tasks named into its categories,
the way turbo's leaves are named: `check` takes `typecheck:*`, `lint:*` and
`test:*:fast`, `test:slow` and `test:e2e` take `test:*:slow` and `test:*:e2e`,
`build:ci` takes check's plus `compile:*` and `pack:*`, and `build` takes them
all. A `test:pester:fast` task joins `check` with no registration. In a turbo build
it runs after turbo's namesake, so it can test what turbo built, and without
turbo an aggregate exists wherever the repo's tasks fill it.

Sync emits a category only where a task matches it, since mise fails a run on a
glob matching nothing, so deleting the last task in one is drift that verify
reports. An `*` stands for one segment: `test:*:fast` doesn't reach
`test:a:b:fast`. Verify also reports a repo task named like one turbo runs, such
as its own `typecheck:ts`, which `check` would otherwise run twice.

The fragment holds globs, which mise expands when the aggregate runs, so a task
named into a category joins wherever mise can see it: a user's global config, a
config above the repo, or a `*.local.toml`. A developer's own `lint:wip` joins
their local `check` wherever a shared `lint:` task has the fragment carry
`lint:*`; sync never emits a glob for a local task alone. CI has none of those
configs, so it runs the repo's shared tasks alone.

## gtb's tasks as mise tasks without turbo

In a single-package repo that doesn't depend on turbo, the fragment also carries
each of gtb's tasks that applies (`lint:eslint`, `typecheck:ts` and the like)
as a mise task running `gtb task <name>`, so the aggregates collect them by
category like the repo's own. Each depends on the gtb tasks it needs, resolved
to whichever runs in its place, such as `compile:tsdown` for `compile:ts`.

The repo's `generate:*` scripts come along as mise tasks running the script
through its package manager (npm where none is found), with `generate` running
them all, and a task reading generated sources depends on `generate`. They run
every time, as turbo's uncached single-package codegen does.

Each of gtb's tasks lists its turbo inputs as `sources` and its outputs as
`outputs`, so mise skips it while they're unchanged and reruns it when an
output goes missing, as turbo's cache would. A task turbo never caches, such as
the Codecov upload, lists neither and runs every time. A dependency that runs
reruns its dependents, which stands in for turbo folding a dependency's hash
into theirs. The fragment then sets `task.source_freshness_hash_contents`, so a
`generate:*` script rewriting identical files leaves the tasks reading them
skipped. That setting covers the repo's own tasks too, so it comes only with
gtb's tasks.

Sync skips a name the repo defines itself, aliases included: conf.d outranks the
repo's file tasks and its `mise.toml` outranks conf.d, so either way one task
would silently replace the other. Define one only to replace gtb's. A repo
depending on turbo gets none, since turbo runs them, whether gtb generates its
config or the repo writes its own, and so does a monorepo, which needs turbo.

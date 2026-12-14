---
name: gtb-build-pipeline
description: Build pipeline guidance for projects using @gtbuchanan/cli. Covers the Turborepo task graph, gtb sync and verify, the gtb hk pre-commit runner, the gtb changeset catalog gate, the gtb turbo wrapper (PATH normalization, plus Android/Termux setup), consumer script customization, and test-bucket strategy. Trigger keywords - @gtbuchanan/cli, @gtbuchanan/pnpm-termux-shim, turbo.json, gtb sync, gtb verify, gtb turbo, gtb task, gtb hk, gtb changeset check, hk:all, hk:base, mise conf.d, mise.tasks.toml, pnpm catalog, compile:ts, pack:npm, deploy:skills, task graph, transit, unable to spawn child process, turbo on Termux.
---

# @gtbuchanan/cli build pipeline

Turborepo-based build pipeline orchestrated by the `gtb` CLI. Each package defines leaf-task scripts in `package.json`; Turborepo handles dependency ordering, caching, and parallelism.

## Orchestration

`gtb turbo run <aggregate>` works in every repo shape. A **monorepo**'s
root scripts alias it; the starred ones are missing where the root lints,
type-checks or deploys skills itself
([why](#roots-with-leaves-carry-their-own-aggregates)):

- `pnpm check`\* → `gtb turbo run check`
- `pnpm build`\* → `gtb turbo run build`
- `pnpm build:ci`\* → `gtb turbo run build:ci`
- `pnpm pack` → `gtb turbo run pack`
- `pnpm test:slow` → `gtb turbo run test:slow`
- `pnpm test:e2e` → `gtb turbo run test:e2e`
- `pnpm coverage:merge` → `gtb turbo run coverage:merge`
- `pnpm deploy:skills` → `gtb turbo run deploy:skills`

### Single-package repos have no aggregate aliases

When the root _is_ the lone package (no `packages` globs in
`pnpm-workspace.yaml`), `gtb sync` generates none of the scripts above —
invoke the aggregate directly instead:

```sh
gtb turbo run check
gtb turbo run build
```

An alias would become the root task's command and re-enter turbo
([why no alias works](references/root-aggregates.md#aliases-re-enter-turbo)).
`gtb verify` reports any root script that shadows an aggregate.

### Roots with leaves carry their own aggregates

A monorepo root's own leaves roll up through `//#lint`, `//#typecheck`,
`//#check`, `//#build:ci` and `//#build`, which only an unfiltered run
reaches; package aggregates list package leaves alone
([why](references/root-aggregates.md#root-leaves-stay-out-of-package-aggregates)).
Such a root gets no alias for these, so run `gtb turbo run check`
directly, and `gtb verify` reports a root script named for any of them.

`gtb turbo` runs `turbo` with every PATH entry rewritten to an absolute
path first. Turbo resolves the package manager once from the invoking
directory, then spawns it from each package's directory, so a match from
a relative entry no longer resolves. See
[Android-Termux setup](#android-termux-setup) below for when that bites.

`pnpm verify`, `pnpm prepare`, and `pnpm run gtb <cmd>` invoke the CLI directly.

## Task graph

Aggregate tasks exist only as `dependsOn` targets — no corresponding script:

```text
generate:* → generate + ^generate → typecheck:ts, compile:ts, lint:eslint, test:vitest:*
^transit → transit → typecheck:ts, lint:eslint, test:vitest:*
^generate + ^transit → //#typecheck:ts, //#lint:eslint
typecheck:ts → typecheck → check
typecheck:ts → lint:eslint → lint → check
^compile + transit → test:vitest:fast → check
^compile + transit → test:vitest:slow → test:slow → build
compile:ts → pack:npm → pack → test:vitest:e2e → test:e2e → build
lint:eslint → deploy:skills → build
check + compile + pack → build:ci → build
```

This is the maximal graph. Every node and edge is capability-conditional: a workspace that publishes nothing gets no `^compile`, `compile:ts`, `pack:npm` or `pack`, and one without ESLint gets no `lint:eslint`. A root Cargo workspace adds its crates ([Rust reference](references/rust.md)).

Leaf tasks, per-package, run via `gtb task <name>`:

- `typecheck:ts` — TypeScript type checking
- `compile:ts` — TypeScript compilation to `dist/source/` ([`compile:tsdown`](references/tsdown.md) with a `tsdown.config.*`)
- `lint:eslint` — ESLint with cache + zero-warning threshold
- `pack:npm` — npm tarball creation (publishable packages only); also copies
  the package `README.md` and its `LICENSE` (the package's own, else the
  workspace-root one) into `dist/source/` so the tarball ships them
- `test:vitest:fast` — fast unit/integration tests with coverage
- `test:vitest:slow` — slow tests (testcontainers, etc.) with coverage
- `test:vitest:e2e` — e2e tests against packed tarballs, no coverage
- `test:vitest` — fast + slow (coverage merged)
- `coverage:vitest:merge` — merge fast + slow coverage blobs
- `coverage:codecov:upload` — upload the coverage reports (CI only)
- `deploy:skills` — symlink authored Agent Skills to agent directories

Vitest tasks don't hash `CI`, so local and CI runs share cache entries. In exchange they pass `--allowOnly=false --update=none`, unless you forward either option yourself (`-u`).

### Root tasks

Work owned by the workspace root rather than any package is emitted as a turbo root task (`//#<name>`), backed by a root `package.json` script of the same name and wired into the root's own copy of the aggregate its per-package counterpart feeds ([why](#roots-with-leaves-carry-their-own-aggregates)):

- `//#lint:eslint` — root has its own `eslint.config.*`. Lints root files per-package lint never sees; `//#lint` depends on it.
- `//#deploy:skills` — root has its own `skills/`. Skills consumed as `<root>/skills/<name>/SKILL.md` — the `skills` CLI reading a repo tarball, a dotfiles script symlinking a clone — can't move into a package, so a workspace can package everything else and still author skills at the root; `//#build` depends on it.
- `//#typecheck:ts` — root has TypeScript of its own, typically the `eslint.config.ts` / `vitest.config.ts` that per-package `typecheck:ts` never sees; `//#typecheck` depends on it.

All are monorepo-only: where the root _is_ the lone package, its per-package task already covers those files.

**`//#typecheck:ts` keys on sources, not on a tsconfig.** Sync writes a root `tsconfig.json` at every workspace root, so its presence says nothing about whether there is anything to check — and a config whose `include` matches no file is an error to tsc (`TS18003`), not a no-op. The task is therefore emitted only when the root actually holds a TypeScript file that `include` reaches: a root-level `*.ts`, or one nested under `bin/`, `scripts/`, `src/`, `test/`, or `e2e/`.

**`//#lint:eslint` and `//#typecheck:ts` depend on `^transit`.** Turbo resolves `^transit` from the root through the root manifest's workspace dependencies, so an edit to a workspace package the root consumes — its ESLint config, a shared tsconfig — reaches the root task's hash. A bare `transit` or `generate` would resolve against the root itself and dangle. Nothing is lost on the artifact side: workspace packages export TypeScript source in-workspace, so the root type-checks and lints against sources without waiting on a compile.

A root task's script _is_ its command, so a root owning one gets no `gtb turbo run <name>` alias for it — the alias would re-enter turbo and trip the recursion guard above. At such a root `pnpm deploy:skills` deploys the root's own skills; `gtb turbo run build` (or `gtb turbo run deploy:skills`) reaches every package's copy.

### Codegen tasks (`generate:*`)

Any `generate:*` script in a package's `package.json` is picked up as codegen and ordered ahead of the tasks reading generated sources. Those also wait on their dependencies' codegen ([why](references/transit-node.md)).

Where the _leaf_ tasks get declared depends on the repo shape, because only the package knows what its codegen reads and writes. That matters: turbo restores a cached task's declared `outputs` on a hit, so a leaf with none skips the run and restores nothing, and the generated files stay missing while every downstream task reports success. A script name can't tell `gtb sync` its outputs.

**Monorepo** — the root `generate` aggregate names no leaves, only `^generate`, and each package declares its own leaves in a package configuration (`packages/<pkg>/turbo.json`):

```json
{
  "extends": ["//"],
  "tasks": {
    "generate": { "dependsOn": ["$TURBO_EXTENDS$", "generate:prisma"] },
    "generate:prisma": {
      "inputs": ["prisma/schema.prisma"],
      "outputs": ["src/generated/**"]
    }
  }
}
```

`$TURBO_EXTENDS$` keeps the root's `^generate`, which this `dependsOn` would replace (below turbo 2.7, list `^generate`). The root names no leaves, because turbo aborts the entire run when a task in `dependsOn` resolves to no definition anywhere in the config chain (`Could not find "<pkg>#generate:prisma" in root turbo.json`). A package that never writes this file therefore fails quietly: codegen is skipped and downstream tasks read whatever is on disk. `gtb verify` closes that gap: it reports packages with `generate:*` scripts and no package configuration, leaves missing from `generate`'s `dependsOn` or `$TURBO_EXTENDS$` not first in it, and leaves declaring neither `outputs` nor `cache: false`.

**Single-package repo** — turbo offers package configurations only for workspace packages, and the lone `turbo.json` is sync-owned, so there is no seam to hand off to. Sync declares the leaves itself with `cache: false`. Codegen then re-runs on every invocation, which is slower than a cache hit and the only safe default when the outputs are unknowable.

### Non-obvious dependencies

- **`lint:eslint` depends on `typecheck:ts`** — prevents confusing linter output from type errors. ESLint (via `typescript-eslint`) runs its own type resolution, so the dep isn't strictly required; consumers who prefer parallelism over cleaner output can remove it. Cross-package invalidation doesn't ride on this edge — `lint:eslint` declares its own `transit` dep — so dropping it costs only the output ordering.
- **`typecheck:ts`, `lint:eslint`, and every vitest task depend on `transit`** — see [The `transit` node](#the-transit-node). This includes `test:vitest:e2e`: it reads packed tarballs, but its own sources import fixture helpers from source-only workspace packages.
- **Compile and test tasks gate on `^compile`, not `^compile:ts`** — the aggregate covers every compile flavour a dependency uses, where a leaf names one toolchain. It resolves to a no-op for a dependency that compiles nothing.
- **Test tasks don't depend on `typecheck:ts`** — parallelism wins.
- **`deploy:skills` depends on `lint:eslint` same-package (no `^`)** — catches broken frontmatter and markdown in `SKILL.md` before deploy. Skills are authored independently per package; there's no topological chain.
- **`build:ci` excludes `test:slow`, `test:e2e`, `deploy:skills`** — CI runs fast tests; slow/e2e run on full builds; CI has no agents to serve skills to.

`deploy:skills` keys on `skills/**` and `skills-npm.config.ts` only. If you install or remove an agent and want existing skills resymlinked into the new agent's project-local dir, run `gtb turbo run deploy:skills --force` once — turbo's cache otherwise reports HIT and skips the redeploy.

### Who owns what in `dist/source`

Several tasks write the published output directory, each declaring `outputs` for only its own share, and `compile:ts` clears the directory before emitting. See [the `dist/source` ownership reference](references/dist-source-ownership.md) before changing an input or output glob or overriding `compile:ts`.

### The `transit` node

`transit` is a scriptless turbo node, depending only on `^transit`, that pulls every transitive workspace dependency's file hashes into a consumer's task hash. Tasks reading a dependency as source rather than as a build artifact need it — without it they replay a cached pass after that dependency changed, a stale green. See [the `transit` node reference](references/transit-node.md).

## `gtb sync` and `gtb verify`

`gtb sync` reconciles generated state:

- `turbo.json` tasks + aggregates, rewriting any hand edit
- per-package `tsconfig.json` / `tsconfig.build.json`, plus a scaffolded root `tsconfig.base.json`, keeping keys gtb doesn't write
- per-package + root `package.json` scripts
- `.config/mise/conf.d/gtb.toml` — shared mise settings and hk's tasks, written only when the repo has a mise config (`mise.toml`, `.mise.toml`, `.config/mise.toml` or `.config/mise/config.toml`)

Run after adding packages, changing the task graph, or updating tooling. Without `--force`, existing script values are preserved — this is how packages keep custom overrides. Use `--force` only when intentionally resetting scripts to their generated defaults.

**Codecov flags and gating.** `coverage:codecov:upload` names each flag after the package's unscoped `package.json` name (`@acme/utils` → `utils`), never the directory basename, which a worktree or clone renames. Packages colliding after scope-stripping silently share a flag. The leaf is uncached (`cache: false`) so every commit reaches Codecov: a cached skip leaves no report and so no status, and a required check that never reports blocks a PR forever. `codecov.yml` declares no per-flag statuses; the two repo-wide `coverage.status` checks cover every package and are the ones to require.

**The base tsconfig.** Every generated config extends `./tsconfig.base.json`, the one tsconfig the consumer hand-authors to pick a shared `@gtbuchanan/tsconfig` variant. Sync scaffolds it (extending `@gtbuchanan/tsconfig/node.json`) only when absent and never overwrites it, so an edited variant survives re-sync. `gtb verify` checks its presence — not its contents — since a missing base silently breaks every generated config's `extends`.

**Single-package tsconfigs.** When the root _is_ the lone package (no `packages` globs in `pnpm-workspace.yaml`), the root and per-package tsconfig layers target the same files, so sync collapses them into one: both `tsconfig.json` and `tsconfig.build.json` extend `./tsconfig.base.json`, and the build config carries the root layer's `declaration`/`sourceMap` alongside the package layer's `outDir`/`rootDir`/`include`. Package `extends` paths are derived from the package's actual depth below the root, not assumed to be `packages/<name>`.

mise loads every file in `.config/mise/conf.d/` beside the repo's own config with no `include`, so sync owns `gtb.toml` without touching the hand-authored config, and a key the repo sets itself still takes precedence. `gtb verify` asserts the file is current. hk's part needs an `hk.pkl` or `.config/hk.pkl`. mise runs every file's hooks: drop a repo's own `hk install`. A repo upgrading from an older gtb deletes its root `mise.tasks.toml` and the `includes` entry loading it, whose tasks override the generated ones; verify reports the leftover.

`gtb verify` validates no drift from the expected baseline. Exits non-zero if anything is out of sync. Run in CI as a drift gate. It reports exactly what `gtb sync` would change, plus the problems only a hand edit fixes. Use `--ignore <name>` to skip a specific task or script — prefer fixing the drift. The mise check self-skips when the repo has no mise config, and the `turbo.json`, script and tsconfig checks when the root doesn't depend on `@gtbuchanan/cli`, so an hk-preset adopter runs plain `gtb sync`.

Most checks compare a file against what sync would generate. One doesn't: the `generate:*` package configurations described above are author-owned, so verify asserts they exist and are wired correctly instead of regenerating them (`--ignore generate:<name>` opts a script out).

**Published packages can't depend on private ones.** `gtb verify` carries the other non-generated check: every install-time workspace dependency of a published package must itself be published. pnpm rewrites a `workspace:` specifier to the linked package's concrete version at pack time and never asks whether that version reached the registry — a `private: true` package still has a `version` to substitute — so the tarball ships a dependency no consumer can resolve, and `pnpm publish` says nothing. The check covers `dependencies`, `peerDependencies`, and `optionalDependencies`, since all three survive publish and take the same rewrite. Two things are exempt: `devDependencies`, which publishing strips, and anything `bundleDependencies` actually bundles, which the tarball carries itself. The remedy is publishing the dependency, or moving it to `devDependencies` when it's build-time only — a workspace package a bundler inlines is exactly that, and belongs there regardless. See [the published dependencies reference](references/published-dependencies.md) before treating `bundleDependencies: true` as an exemption or leaning on an e2e suite to catch this.

## Pre-commit hooks (`gtb hk`)

`gtb hk` runs the [hk](https://hk.jdx.dev) pre-commit hooks, and is what the generated `hk:all` / `hk:base` mise tasks call. It locally applies fixes and in CI runs a non-modifying check (keyed on the `CI` env var), mirroring prek's `run`.

- `gtb hk base [ref] [-- <hk args>]` — runs hk on files changed from a base ref (default `origin/main`; pass a ref to override). On shallow clones it fetches the base first, then hands the range to hk as `--from-ref=<base> --to-ref=HEAD`. Forward args to hk after the ref, e.g. `gtb hk base -- -S eslint` targets a single hook.
- `gtb hk all [-- <hk args>]` — runs hk across every file.

Invoked via mise (`mise run hk:base`) so hk and its tools resolve from mise. The mise task resolves `gtb` itself per repo shape — see the `.config/mise/conf.d/gtb.toml` notes above.

## Changeset gate (`gtb changeset check`)

`gtb changeset check [--since <ref>] [--ignore <pkg>]` is the PR releasability gate. It runs `changeset status`, then a catalog gate that fails when a pnpm catalog change reaches a published package with no changeset releasing it — a bump `changeset status` cannot see, since the catalog lives at the workspace root and belongs to no package. Both run against one base ref (default `origin/main`). An empty changeset is **not** coverage. See [the changeset gate reference](references/catalog-changeset-gate.md) before changing what counts as a consumer, as coverage, or as a change.

## Android-Termux setup

Turbo `^2.10.8` runs from `node_modules` on Termux, so no Termux-packaged turbo is needed. Spawning `pnpm` takes `@gtbuchanan/pnpm-termux-shim`, which the CLI carries and `gtb turbo` puts first on PATH, so run turbo through `gtb turbo` rather than plainly. Separately, run heavy aggregates (`build`, `test:slow`, `test:e2e`) with `--concurrency=1` on any memory-constrained host. See [the Android-Termux reference](references/android-termux.md) for the setup and why `gtb turbo` doesn't set the concurrency ceiling itself.

## Customizing behavior

Consumers override behavior by replacing `package.json` script values. No hooks or plugin system.

To keep a custom script value:

1. Edit the script in `package.json`.
1. Run `gtb sync` — non-destructive by default, preserves existing values.
1. `gtb verify` still passes: the missing-script check flags absent required scripts, not different values.

To reset to generated defaults: `gtb sync --force`.

## Test strategy

Two axes — speed (fast vs slow) and target (source vs artifact):

|      | Source (coverage, no pack) | Artifact (no coverage, needs pack) |
| ---- | -------------------------- | ---------------------------------- |
| Fast | Unit + fast integration    | —                                  |
| Slow | Testcontainers, etc.       | E2E (Playwright, CLI tools)        |

Per-package configs:

- `vitest.config.ts` — source tests (coverage via `configurePackage()`)
- `vitest.config.e2e.ts` — artifact tests (no coverage)

Slow tests use Vitest's native tag system; `--tags-filter` controls which run. Full Vitest configuration lives in the `gtb-vitest` skill (not yet published).

CI coverage merging: per-package runs write to `dist/coverage/`. CI uploads fast and slow as separate artifacts; a merge job downloads both and runs `vitest --merge-reports` to produce the unified report.

## Aggregate semantics

New per-package tasks plug into aggregates via `dependsOn`. Pick the aggregate by scope:

- `check` — fast correctness checks. Runs on pre-commit. Put typecheck, lint, and fast tests here.
- `build:ci` — PR-suitable. Skips slow tests, e2e, and skill deploys.
- `build` — full local validation. Everything in `build:ci` plus `test:slow`, `test:e2e`, and `deploy:skills`.

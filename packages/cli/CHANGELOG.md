# @gtbuchanan/cli

## 4.5.1

### Patch Changes

- 161d8d1: Remove `turbo-run`'s cache check

  `turbo-run` no longer dry-runs turbo through `pnpm dlx` to skip `pnpm install`
  on a full cache hit. The check cost more than the install it skipped, and on
  Windows its `pnpm dlx` left an entry in the cached pnpm store that failed
  `pnpm store prune` on the next restore. turbo now runs from `node_modules`.

  Breaking: `turbo-run`'s `cache-hit` output and the `pnpm-resolve-pinned` action
  are removed. Drop any step reading either.

## 4.5.0

### Minor Changes

- ea31e58: Generate a binary archive's files with the crate's own binaries

  `[[package.metadata.gtb.binaries.generate]]` takes a `build` command naming
  one of the crate's `[[bin]]` targets, archived or not, and the `artifacts` it
  produces. `pack:binaries` builds and runs it after the release build, writing
  its stdout to a sole artifact, and packs each artifact beside the binaries, so
  a file such as a manifest no longer has to be committed and kept in step.
- 90a4c2d: Run a single-package root's own tasks beside a Cargo workspace

  turbo reads a single-package root as the monorepo root `//` once Cargo support
  is on, so `gtb verify` refused a root with tasks of its own, such as ESLint over
  a Rust repository's Markdown. Sync now also writes each task the root runs
  under its `//#` key, and forbids a root script named as one of its aggregates.

## 4.4.0

### Minor Changes

- e5a36b0: Archive a crate's binaries for the host target under `pack`

  A crate declaring `[package.metadata.gtb.binaries]` gets
  `<crate>-<version>-<target>.tar.gz`, or `.zip` on Windows, in
  `dist/packages/binaries/` from the new `pack:binaries` task. `bins` picks the
  binaries, every `[[bin]]` by default, and `include` lists checked-in files to
  pack beside them.

  `gtb publish` attaches a crate's archives from there to its
  `<crate>@<version>` release, with a `SHA256SUMS` beside them, and fails the
  release of a crate that ships archives but has none to attach, which then
  stays off crates.io too. A crate whose release already exists needs none. A
  crate that ships archives gets its release even with `publish = false`.

### Patch Changes

- 018bbb3: Pass `CARGO_HOME` and `RUSTUP_HOME` through to `pack:cargo`

  turbo's strict environment mode kept both from the task, so its cargo read the
  crates from `~/.cargo` wherever CI moves the homes. Cargo then rebuilt every
  dependency in place, and a parallel `cargo test` could fail its doctests with
  E0460.

## 4.3.0

### Minor Changes

- 5a2f865: Package and verify a Cargo workspace's crates under `pack`

  `pack` now runs `pack:cargo`, which runs `cargo package` over every member
  crate bound for crates.io, so a crate whose archive doesn't build fails CI
  instead of its publish. Crates with `publish = false`, or a `publish` list that
  leaves out crates.io, are left out. Needs Cargo 1.90 or later.

  Each crate's archive lands in `dist/packages/cargo/`, which `ci.yml` uploads in
  its `packages` artifact beside the npm tarballs.
- 71a0b01: Version Cargo crates with changesets and publish them to crates.io

  A changeset now releases a crate of a root virtual Cargo workspace by name:
  `gtb version` bumps its `Cargo.toml`, the requirements on it and `Cargo.lock`,
  and `gtb changeset check` requires a changeset for a change to it or to
  anything it inherits from the root's `[workspace]` tables.
  `gtb publish` publishes each crate whose version crates.io lacks, through
  trusted publishing or `CARGO_REGISTRY_TOKEN`, and creates a `<crate>@<version>`
  GitHub release. Needs Cargo 1.90 or later.

  Set `publish = false` on every crate not meant for crates.io, and run `pack`
  before `gtb publish`, as `cd.yml` does: it refuses to publish an archive that
  differs from the one `pack` verified. `version.workspace = true` isn't
  supported yet. `changedFilePatterns` in `.changeset/config.json` applies to
  crates too, so add `!tests/**` beside a `!test/**` to keep a crate's
  integration-test edits from needing a changeset. A `Cargo.lock` change isn't
  counted, as a `pnpm-lock.yaml` one isn't.

### Patch Changes

- 30c4f57: Run `gtb version` and `gtb changeset check` through changesets' libraries

  Both commands now call changesets' library packages instead of spawning the
  `changeset` CLI, with the same results. `gtb version` refuses a
  `.changeset/config.json` that sets `commit`, since committing is left to
  changesets/action.
- 6456e4d: `gtb publish` creates each GitHub release as a draft, uploads its assets, then
  publishes it, so a run that dies partway can no longer leave a published
  release missing its assets. A draft left by an earlier run, or by anyone else,
  is deleted and replaced rather than published as found.
- b02dc5b: Skip a repository URL that names no owner

  A root `homepage` or `repository.url` such as a gist's parses as a hosted
  repository with no owner. `gtb` now passes over it for the other URL, and
  reports neither set when both lack one, instead of building release URLs with
  a null owner.

## 4.2.0

### Minor Changes

- 24ec872: Run test:bats:fast's suite files concurrently

  Each `test/**/*.bats` file runs in a bats process of its own, up to one per
  core, so a repository with several suites no longer runs them one after
  another. Each suite's start is logged, and its output prints whole as it
  finishes; the task fails naming every suite that failed, after all of them
  have run.

  Set `BATS_NO_PARALLELIZE_ACROSS_FILES`, bats' own opt-out, to run the suites
  one at a time, for suites that share state or a device short on memory.
  Arguments passed to the task reach each suite's process, so an option naming
  one output for the run, such as `--output` with a report formatter, is written
  once per suite, and the output is a TAP stream per suite rather than one.

### Patch Changes

- 250bacf: Rerun a Cargo workspace's lint and check only for changes they cover

  The workspace's `lint` and `check` depended on JavaScript tasks that have no
  command in it but hash every file in the repository, so an edit anywhere reran
  the workspace's clippy and `cargo check`. They now depend on its Cargo tasks
  alone. Run `gtb sync` to regenerate `turbo.json`.
- 1dd16e4: Fail only test:bats:fast when an install is missing bats

  gtb resolved bats and its libraries when its command registry loaded, so an
  install missing one crashed every command, `gtb sync` and `gtb termux` among
  them. They now resolve when `test:bats:fast` runs.

## 4.1.0

### Minor Changes

- acfbf1b: Ship bats-support and bats-assert with test:bats:fast

  A suite loads them with `bats_load_library bats-support` and
  `bats_load_library bats-assert`, with no dependency or path of its own.
  `test:bats:fast` puts gtb's copies on `BATS_LIB_PATH` ahead of the caller's
  value, or ahead of bats' `/usr/lib/bats` default when the caller sets none.

### Patch Changes

- a788b5c: Support repositories that run gtb from mise with no package.json

  `gtb sync` and `gtb verify` failed reading a root manifest such a repository
  doesn't have. They now generate and check its mise fragment, `test:bats:fast`
  and the aggregates included.

  `gtb termux run` no longer requires a package manager. Where gtb comes from
  the repository's mise pin, the container installs that one tool through mise
  and runs the task's mise aggregate, taking the repository's other tools from
  the Termux packages `--package` names.

## 4.0.0

### Major Changes

- 427a45f: Link agent skills through mise and pnpm

  `deploy:skills`, `gtb prepare` and the `skills-npm` peer are gone. Run
  `pnpm gtb sync`, delete `.agents/skills/` and `.claude/skills/`, then run
  `pnpm install` and `mise install` to recreate them, linked.
- 82d4c4d: Keep a monorepo root's tasks out of each package's aggregates

  The `lint`, `typecheck` and `build` aggregates no longer list the root's own
  `//#lint:eslint` and `//#typecheck:ts`. Turbo applied those definitions to every
  package, so any root file changed the hash of every package's `lint`, `check`
  and `build`, and a root lint failure failed every package's build. The root's
  tasks now roll up through `//#lint`, `//#typecheck`, `//#check`, `//#build:ci`
  and `//#build`, which an unfiltered `gtb turbo run check` still reaches and a
  filtered run no longer waits on.

  A root carrying one of these aggregates can't keep a script of the same name,
  since turbo would run it as the aggregate's command and an alias would re-enter
  turbo. `gtb sync` stops generating the `check`, `build:ci` and `build` aliases
  there and deletes the ones it generated before, and `gtb verify` fails while a
  hand-written script under one of these names remains. After upgrading, run
  `gtb sync`, then `gtb turbo run check` (or `build`, `build:ci`) in place of
  `pnpm check`.
- bd4bf37: Generate turbo config only where the root depends on turbo

  In a repository that builds with gtb but doesn't depend on `turbo`, `gtb sync`
  no longer maintains `turbo.json` or the package scripts. Add `turbo` to the
  root `devDependencies` to keep them. A monorepo whose packages have tasks
  needs it: `gtb verify` reports one without it, since only turbo runs them.

### Minor Changes

- 124df91: Run bats suites under `test/` as `test:bats:fast`

  A package holding a `*.bats` file anywhere under `test/` gets a
  `test:bats:fast` leaf in `check`, which runs `bats --recursive test` from the
  `bats` package the CLI now depends on, so a repository drops its own bats
  dependency. On Windows it runs through Git's bash, since a bare `bash` there
  can resolve to WSL's.

  A monorepo root with suites under its own `test/` gets `//#test:bats:fast` in
  `//#check`, for scripts that live outside every package, such as chezmoi's
  `home/`.
- 0564110: Generate the mise aggregates, plus gtb's own tasks without turbo

  `gtb sync` adds `check`, `build:ci`, `build`, `test:slow` and `test:e2e` to the
  mise fragment, each running the tasks named into its categories (`lint:*`,
  `test:*:fast` and the like), after `gtb turbo run` in a turbo build. A
  single-package repository without turbo also gets gtb's own tasks and its
  `generate:*` scripts, run ahead of the tasks reading generated sources, and mise
  skips gtb's tasks while their inputs and outputs are unchanged. Any task the
  repository defines itself is left out.
- 66992c4: Collect and upload a Cargo workspace's test coverage

  The workspace package's `test` now runs `gtb task test:cargo`, which runs the
  workspace's tests under `cargo llvm-cov` and writes lcov to
  `dist/coverage/cargo/lcov.info`. CI uploads it to Codecov under the
  workspace's metadata `name`, and turbo caches it with the test results.
  `coverage:merge` runs it too, restoring the report from cache.

  Install cargo-llvm-cov and rustup's `llvm-tools-preview` component wherever
  `check` runs, such as with mise's `cargo-llvm-cov` and `rust` with
  `components = "llvm-tools-preview"`. Without them `check` fails with an
  install hint. On Android, where Termux's `rust` can't run instrumented tests,
  it runs plain `cargo test` instead. Run `gtb sync` to pick up the new `test`
  override.
- 428e206: Add `gtb termux exec` and `gtb termux run`

  They run a command or a turbo task in a Termux userland: natively on a Termux
  device, and in `termux/termux-docker` anywhere else. `gtb termux run` runs gtb's
  mise aggregate in place of turbo where the repository adds its own mise tasks to
  it.

### Patch Changes

- 151bda1: Build each binary Cargo crate for release, cached

  turbo's `build` on a Cargo crate ran a plain dev `cargo build`, uncached, so a
  repository installing its binaries had to build them outside turbo. `gtb sync`
  now overrides `build` for every crate with a binary target to run
  `cargo build --release --locked --package=<crate>`, cached with its binaries
  under the target directory's `release/` as outputs, and the target directory
  follows a moved `build.target-dir`. Run `gtb sync` to add the overrides.
- 9832fea: Run gtb through the repository's own package manager from mise tasks

  The generated hk mise tasks ran gtb with `pnpm exec` in any repository
  depending on `@gtbuchanan/cli`, which fails where npm, yarn or bun installed
  it. gtb now detects the package manager from the lockfile or the
  `packageManager` and `devEngines` fields, and runs gtb through it, such as
  with `npx gtb` for npm. Run `gtb sync` to regenerate the tasks.
- 049b09c: Lint each Cargo crate with the workspace's clippy flags

  A crate's own `lint` task ran turbo's built-in clippy, which skips test
  targets and passes on warnings, so a turbo run filtered to one crate accepted
  code that the workspace's `lint`, and CI with it, rejected. `gtb sync` now
  generates an override for every member crate `cargo metadata` lists, running
  `cargo clippy --package=<crate> --locked --all-targets -- -D warnings`. Run
  `gtb sync` to add them, and again when a crate is added or renamed.

  In a root Cargo workspace, `gtb sync` and `gtb verify` now run
  `cargo metadata`, so cargo has to be on PATH wherever they run. Where it
  fails, `gtb verify` reports why and each crate keeps turbo's clippy.

## 3.0.0

### Major Changes

- 9c1acf3: Drop the scopes from `gtb sync` and `gtb verify`

  Both commands now always run in full and reject any positional argument, so
  `gtb sync mise` or `gtb verify toolchains` exits 1 instead of running. Replace
  a scoped call with a bare `gtb sync` or `gtb verify`, or an hk step with
  `Defaults.gtbCliSteps` from `@gtbuchanan/hk-config`.

  `gtb verify` also fails when `mise.tasks.toml` is missing or edited, not only
  when `mise.toml` lacks its include.
- 70c2055: Find a mise config wherever mise reads one, `.config/` included

  `gtb sync` now recognizes `mise.toml`, `.mise.toml`, `.config/mise.toml` and
  `.config/mise/config.toml`, and turbo's global dependencies hash every mise
  config and lockfile present.

  The `hk:all` / `hk:base` tasks move from `mise.tasks.toml` to
  `.config/mise/conf.d/gtb.toml`, which mise loads with no `include`, so
  `gtb verify` no longer asks for a `[task_config] includes` entry. After
  upgrading, run `gtb sync`, then delete `mise.tasks.toml` and its `includes`
  entry: while both remain, the old tasks override the new ones, so `gtb verify`
  fails until the file is gone.

### Minor Changes

- 73cad1e: Run a root Cargo workspace's crates through turbo

  `gtb sync` turns on turbo's `experimentalCargoWorkspaces` flag when the
  repository root's `Cargo.toml` declares a virtual workspace, so `lint`, `check`
  and `build` run clippy, `cargo check` and `cargo build` on its crates. It
  declares `lint` and `check` even where no JavaScript task feeds them, so `check`
  always runs clippy, and sets `cache: true` on both, since turbo otherwise leaves
  every Cargo task uncached wherever Cargo config exists outside the repository.
  Keep settings that change build output, such as `rustflags`, in the
  repository's own `.cargo/config.toml`. Run `gtb sync` to update `turbo.json`.

  Unfiltered, `lint` runs clippy over every target, test code included, and fails
  on any warning (`cargo clippy --workspace --all-targets -- -D warnings`). A
  workspace with clippy warnings now fails `check` until they are fixed or
  allowed, and so does one with a bench that needs nightly features on a stable
  toolchain, since `lint` now compiles benches. The turbo peer range rises to
  `>=2.10.13`, the first turbo that keeps hashing Cargo's environment for a
  task whose command gtb replaces. On earlier releases `lint` replays results
  cached under another `RUSTFLAGS`.

  `check` also runs turbo's `test` task, which is `cargo test` across the
  workspace, or for each crate under `--filter` or `--affected`, cached the same
  way. Since a JavaScript package's own `test` script would join `check` with it,
  `gtb verify` fails on any package holding one beside a root Cargo workspace.

  `gtb verify` also fails on a root Cargo workspace turbo would refuse: one without
  the `[workspace.metadata]` `name` turbo names it by, without a `Cargo.lock` for
  its `--locked` Cargo commands, or with a root crate beside the `[workspace]`,
  which turbo doesn't discover. It fails on one in a single-package repository
  too, where turbo's Cargo support would stop the root's own tasks running, if the
  root has any.
- cfdfb0b: Write `lint:eslint` findings as a SARIF log

  `gtb task lint:eslint` now runs ESLint with a formatter of its own, which
  prints the same `stylish` report as before and writes the findings to
  `dist/findings/eslint.sarif`, a turbo output of the task, with locations
  relative to the git repository root. Findings suppressed by a directive or by
  ESLint's bulk suppressions file appear in the log marked as suppressed. A
  `--format` passed to the task replaces gtb's formatter, and no log is written.

  `eslint` is now an optional peer dependency, at `>=9.0.0`.
- 9ebdbe4: Generate the mise settings every gtb repository shares

  `.config/mise/conf.d/gtb.toml` now sets `min_version = "2026.9.16"`,
  `lockfile = true`, a 3-day `minimum_release_age` that exempts gtb's own
  releases, and `DO_NOT_TRACK`. A repository with an `hk.pkl` or
  `.config/hk.pkl` also gets `HK_MISE` and a `postinstall` hook running
  `hk install --mise`. A key the repository sets in its own mise config still
  wins, so after `gtb sync` you can delete the copies of these settings it
  carries. Delete its own `hk install` hook too: mise runs the hooks of every
  file, so it would install twice.

  The `hk:all` / `hk:base` tasks are now written only where the repository
  configures hk.
- 1e993f7: Check the monorepo root's turbo alias scripts in `gtb verify`

  `gtb verify` now reports a missing `check`, `build` or other turbo alias in a
  monorepo root's `package.json`, which `gtb sync` already adds back on every run.
  `--ignore <name>` exempts one. `gtb sync` also fails on a single-package root
  script that shadows a turbo aggregate, as `gtb verify` already did.
- 1e993f7: Report hand edits to the root `turbo.json` in `gtb verify`

  `gtb verify` now fails when the root `turbo.json` differs in any way from what
  `gtb sync` generates, not only when it lacks a task, since sync rewrites the
  whole file. `--ignore <task>` still exempts a task.
- a880ad7: Remove leaf scripts that no longer apply in `gtb sync`

  A `package.json` script that runs `gtb task <leaf>` after the leaf stops
  applying to its package is now deleted by `gtb sync` and reported by
  `gtb verify`. Left in place it would still run, failing on a missing config or
  running beside a leaf that supersedes it. Scripts holding anything other than
  the command sync writes, with or without arguments, are left alone.
- 7a2cdb8: Bundle published packages holding a `tsdown.config.*` with `compile:tsdown`

  The new leaf replaces `compile:ts` for that package, so a published package can
  inline a private workspace package rather than import one no registry holds.
  It writes to `dist/source` with tsc's extensions and a source map, so existing
  `publishConfig` paths keep working. tsdown is an optional peer dependency;
  `gtb verify` fails for a package with a tsdown config that can't resolve it.

  `compile:ts` now waits on `^compile` rather than `^compile:ts`, so it also
  waits on a dependency bundled by tsdown. Run `gtb sync` to update `turbo.json`.
- 9f5d4b6: Run the npm turbo on Termux instead of `pkg install turbo`

  turbo 2.10.8 publishes its `linux-arm64` binary under `os: ["android",
  "linux"]`, so `node_modules/.bin/turbo` starts on Android and `gtb turbo` no
  longer looks for the Termux-packaged turbo at `$PREFIX/bin/turbo`. That package
  lags upstream and rejects keys `gtb sync` writes into `turbo.json`. The turbo
  peer range rises to `>=2.10.8` to match, and `pkg install turbo` is no longer
  needed.

  On Android, `gtb turbo` also puts `@gtbuchanan/pnpm-termux-shim`'s `pnpm` first
  on turbo's PATH. The CLI takes the shim as an optional dependency, so remove it
  from your workspace root's `optionalDependencies` unless something other than
  `gtb turbo` runs turbo.

  `gtb turbo` now makes every PATH entry absolute before running turbo, so turbo
  finds a root-declared shim from each package directory under pnpm 11 and
  earlier. See the shim's README for the setup.
- 8e78e83: Share the vitest test tasks' cache between CI and local runs

  `test:vitest:fast`, `test:vitest:slow` and `test:vitest:e2e` no longer hash
  `CI`, so a result cached locally replays in CI and the reverse. Run `gtb sync`
  to drop `CI` from their `env` in `turbo.json`.

  In exchange, those tasks now fail a `.only` and a missing snapshot locally, as
  vitest already did in CI. Forward `-u` to write new snapshots, or
  `--allowOnly` to focus a test. A plain `vitest` run outside gtb keeps vitest's
  own defaults.

### Patch Changes

- e98b980: Stop taking a directory for a config file, or a file for a directory

  A directory named like `tsconfig.json`, `eslint.config.*`, `vitest.config.*`
  or a `.pkl` file no longer turns on that toolchain, and a file named `skills`
  or `test` no longer counts as that directory. Each used to put the package in
  the plan and leave `gtb sync` writing config the package couldn't use.
- 6f82268: Spawn commands through `cross-spawn` v8

  On Windows, `gtb` now runs a batch file such as `pnpm.cmd` by its resolved
  path with echo off, and reports a missing command as Node's own `ENOENT`
  rather than through `cmd.exe`. A command `cmd.exe` can't run safely, one
  containing a double quote, `^` or `%`, now throws a `TypeError` instead of
  running.
- a55beac: Upload coverage from fork pull requests to Codecov

  A fork's run has no Codecov token, and Codecov accepts a tokenless upload only
  for a branch named `owner:branch`. `gtb task coverage:codecov:upload` now passes
  the pull request's head label as the branch when its head repository differs
  from its base, so Codecov stops refusing the upload as one to a protected
  branch.
- 971eaf0: Drop the `get-tsconfig` dependency

  `compile:ts` hashes `bin` and `src` directly instead of reading them back
  from each package's `tsconfig.build.json`, where `gtb sync` writes exactly
  those two and `gtb verify` rejects any other `include`.

## 2.1.0

### Minor Changes

- d09d34d: Remove the `manifest` sync scope

  The Pkl toolchain now stamps each publishable `PklProject` under the
  `toolchains` scope, and `gtb version` runs a full sync after
  `changeset version`. `gtb sync manifest` and `gtb verify manifest` now fail with
  an unknown scope.
- 33b8e17: Fail `gtb sync` on drift only a hand edit fixes

  `gtb sync` now reports each such problem, such as a published package depending
  on a private workspace package, and exits 1, so an hk fix step running it fails
  on what its check step reports.
- dd18661: Keep the tsconfig keys gtb doesn't write

  The tsconfigs now come from the TypeScript toolchain, under the `toolchains`
  scope, and the `tsconfig` scope is gone. A rewrite keeps every key gtb doesn't
  own, such as `$schema`, `references`, `exclude` or a tool's own settings, where
  it used to drop them.

  A tsconfig that can't be parsed is reported for a hand fix instead of having its
  compiler options written away, and a base path that isn't a file fails
  `gtb sync` with a message instead of a stack trace.
- f0af8a8: Require `"format": false` in `.changeset/config.json`

  `gtb sync` now sets it, and `gtb verify` fails until it's set. `gtb version`
  formats the CHANGELOGs with hk, and changesets' `"auto"` default would otherwise
  run a root-installed prettier over them first, without eslint-config's options.
  Every other key in the config is kept. Repos that don't depend on
  `@gtbuchanan/cli`, or have no changesets config, are unaffected.

### Patch Changes

- 8cd6f6c: Reject JSON arrays where gtb reads an object

  A `package.json` whose `dependencies`, `scripts`, `exports` or another string
  map holds an array, or a tsconfig or other JSON config holding one where gtb
  expects an object, is now reported instead of being read as an object keyed by
  index. `gtb sync` would otherwise have rewritten such a tsconfig with `"0"`,
  `"1"`, … keys.
- 049541c: Skip build config when the workspace root doesn't depend on the CLI

  `gtb sync` and `gtb verify` skip `turbo.json`, `package.json` scripts and
  tsconfigs in a workspace whose root doesn't depend on `@gtbuchanan/cli`. A repo
  that adopts only the hk preset and runs gtb from mise can now run plain
  `gtb sync` without getting build config it doesn't use.
- b7c0e47: Settle `gtb sync` in one run for a single-package TypeScript root

  The root tsconfig `gtb sync` writes gives a single-package root the typescript
  capability, and the root's scripts and turbo tasks used to catch up only on a
  second sync.

  Toolchains now plan their workspace checks as findings that `gtb sync` applies
  and `gtb verify` reports, so a toolchain can own the files it generates.
- a48bb1f: Write tsconfigs only for a workspace holding TypeScript

  `gtb sync` scaffolded `tsconfig.base.json` and the root tsconfigs in every
  workspace depending on the CLI, TypeScript or not. It now writes them only where
  a package is configured for TypeScript or the root holds TypeScript files. Files
  an earlier sync wrote are left in place.

## 2.0.0

### Major Changes

- fde72e2: Stop generating turbo tasks no package runs

  `compile:skills` is no longer generated when skills and publishing sit on
  different packages, nor `test:vitest:e2e`, with its `test:e2e` aggregate and
  alias, when only a monorepo root has an e2e config.

  Such a repo's `E2E Test` job now fails on the missing task instead of passing
  with no tests. Set `run-e2e: false` on the reusable CI workflow if the repo
  has no e2e tests.
- f700da1: Chain the monorepo `generate` aggregate through `^generate`

  Codegen in a transitive workspace dependency now runs before the tasks that
  read it. `gtb verify` requires each package configuration's `generate` task to
  keep that edge: add `"$TURBO_EXTENDS$"` as the first entry of its `dependsOn`.

  The marker needs turbo 2.7 or later, now an optional peer dependency. On older
  turbo, list `"^generate"` in that `dependsOn` instead.
- 2c38610: Require `skills-npm` v4 as the optional peer dependency

  Upgrade with `pnpm add -D skills-npm@^4`. v4 writes a `skills-npm-lock.json`
  at the workspace root on every install; add it to `.gitignore` beside
  `skills-lock.json`.

### Minor Changes

- 81cedc8: Add `gtb changeset check`, a changeset gate that sees catalog bumps

  `changeset status` maps changed files to packages, but a pnpm catalog bump
  edits only `pnpm-workspace.yaml`, which belongs to no package. pnpm still
  rewrites `catalog:` to the new range at pack time, so every consumer's
  published manifest moves with no version bump behind it.

  The command runs `changeset status`, then diffs the `catalog:` and `catalogs:`
  blocks between HEAD and its merge base with `--since`. It fails when a changed
  entry reaches a published package's runtime dependencies and no changeset
  covers that package. Dev and bundled dependencies, private packages and the
  changesets `ignore` list are excluded, and an empty changeset is not coverage.

  `changeset-check.yml` now runs this command, so its caller must depend on
  `@gtbuchanan/cli`.
- b5e72d8: Add a `toolchains` scope to `gtb verify`

  It runs the rules each toolchain checks for itself. The check that a published
  package depends on no private workspace package moves there from the
  `manifest` scope, so `gtb verify manifest` no longer reports it; a full
  `gtb verify` still does.
- 980a8fa: Disable turbo's agent guidance in the generated `turbo.json`

  When turbo detects an AI agent, it rewrites a managed block into the root
  `AGENTS.md`, which shows up as an uncommitted change in every agent session.
- a5e4cd1: Release a workspace's `.github` package as a `v<version>` GitHub release

  `gtb publish` tags a commit cut from HEAD in which every reference to the
  repository's own `.github/` tree is pinned to that tag, so a caller pinned to
  the release gets the actions and workflows it holds. The commit is built
  through the Git Data API, so `GH_TOKEN` needs Workflows write.

### Patch Changes

- 4960137: Alias the root `build` script whenever `turbo.json` declares `build`

  A monorepo whose only build step is `deploy:skills` now gets the alias, and
  `gtb verify` expects one in a single-package repo of that shape.
- 006add6: Order each aggregate's `dependsOn` members by a fixed rule

  Root tasks come first, then package tasks, each sorted by name. The next
  `gtb sync` reorders the affected `turbo.json` arrays without changing which
  tasks run.
- 6121cdb: Lint the monorepo root through the `lint` and `check` aggregates

  When only the root has an ESLint config, `//#lint:eslint` was generated but no
  aggregate depended on it, so `check`, `build:ci` and `build` never linted the
  root.
- 68ab1e9: Order the check and build tasks after their dependencies' codegen

  Type-check, compile, lint and test tasks now depend on `^generate`, the root's
  lint and type-check included, and test tasks also depend on their own
  package's `generate`.
- ba0f367: Upload every coverage report the test tasks declare

  `gtb task coverage:codecov:upload` uploaded only the merged report. Where
  several exist on disk, such as fast and merged coverage after a local run, it
  now uploads each. Codecov combines them, so the reported coverage is
  unchanged.
- 620e9fc: Drop `--experimental-strip-types` from the self-hosted `gtb` script

  Node 24 strips types by default, so the flag did nothing. `gtb sync` keeps an
  existing script, so remove it by hand or run `gtb sync --force`.
- 34a0892: Point the self-hosted `gtb` shim at `@gtbuchanan/cli` wherever it lives

  It assumed `packages/cli`.
- 9319fee: Run `hk fix --unstaged` at the end of `gtb version`

  The CHANGELOGs `changeset version` writes then pass the release PR's
  pre-commit check without a root-installed formatter.
- aa2ee26: Keep packages without their own ESLint config in the root lint

  The root `lint:eslint` subtracted every workspace glob, so such a package's
  files were linted by nothing. It now subtracts only the packages that run
  their own `lint:eslint`.
- 557f13d: Make the root's lint and type-check tasks depend on `^transit`

  Without that edge, an edit to a workspace package the root consumes, such as
  its ESLint config or a shared tsconfig, replayed the root task's cached pass.
- c0fadc1: Hash the vendored CLI's sources into every task when self-hosted

  Packages run gtb from source by relative path, so no task edge reached the
  CLI, and some edits to it replayed stale cached results. The generated
  `turbo.json` now lists its sources in `globalDependencies`.
- d7759de: Count only directories holding a `package.json` as workspace packages

  That matches pnpm. A deleted package or a branch switch can leave a directory
  holding only untracked `node_modules/` or `dist/`, which `gtb` discovered as a
  package, so `gtb sync` could generate different config there than in a clean
  checkout.

## 1.0.0

### Major Changes

- 345c36e: Remove the `codecov` sync and verify scope

  `gtb sync` no longer writes `codecov.yml` and `gtb verify` no longer checks it
  for drift. `gtb sync codecov` and `gtb verify codecov` now exit non-zero as
  unknown scopes.

  Codecov's `flag_management.default_rules` applies per-package rules to every
  flag it ingests, so the enumerated `flags` and `component_management` blocks
  the generator existed to write are no longer needed. Hand-author `codecov.yml`
  instead; a new package earns the rules the moment it first uploads, which the
  generator could only manage on a re-sync.

### Minor Changes

- 345c36e: Upload coverage to Codecov on every run

  `coverage:codecov:upload` is now generated with `cache: false` and no
  `inputs`/`outputs`, so turbo runs it every time instead of skipping packages
  whose coverage hasn't moved.

  Caching it meant a commit that moved no coverage uploaded nothing, so Codecov
  held no report for that commit and posted no status — and a status check that
  never reports blocks a pull request permanently. Uploading every run is what
  makes `codecov/project` and `codecov/patch` dependable enough to require in
  branch protection. The cost is one Codecov CLI invocation per package per run.

  The upload also passes `--disable-telem`, whose flush otherwise holds the
  process open at the end of each upload.

  Re-run `gtb sync turbo` to pick up the task change.

### Patch Changes

- 46e3238: Stop hashing the compiled output directory into `pack:npm`

  Turbo folds a dependency's task hash into its dependents, so the generated
  `compile:ts` and `compile:skills` edges already key `pack:npm` to the sources
  that produce what it packs. Listing `dist/source/**` on top of that also keyed
  it to whatever a prior run left on disk, so one source state hashed one way in
  a warm tree and another on a fresh checkout — spurious cache misses, with no
  correctness to show for them.

## 0.7.1

### Patch Changes

- 23ae7e2: Generate `deploy:skills` for skills at the workspace root

  A monorepo whose `skills/` sits at the root got no `deploy:skills` task
  at all: the capability was read from the packages alone, so the root's
  copy — which `capabilitiesFor` already detects — went unused. The task
  disappeared the moment `packages:` globs were added to
  `pnpm-workspace.yaml` and the root stopped being the lone package.

  `gtb sync` now emits a `//#deploy:skills` root task and the root
  `deploy:skills` script backing it whenever a monorepo root carries its
  own `skills/`, with `build` depending on it — the shape
  `//#lint:eslint` already uses. `gtb verify` covers it for free, since a
  generated task is one it can report as missing.

  Root skills are not a fallback for per-package ones: both are emitted
  when both exist. They are the case a package can't serve — skills
  consumed as `<root>/skills/<name>/SKILL.md` are invisible inside a
  package, and a private workspace package reaches no consumer at all.

  Because turbo dispatches `//#deploy:skills` through the root script of
  that name, such a root no longer gets the `gtb turbo run deploy:skills`
  alias — it would re-enter turbo and trip the
  `recursive_turbo_invocations` guard. Reach every package's copy through
  `pnpm build` or `gtb turbo run deploy:skills`.

- ad3277d: Generate typecheck:ts for TypeScript at the workspace root

  A monorepo root routinely holds TypeScript of its own — `eslint.config.ts`,
  `vitest.config.ts` — which the generated `//#lint:eslint` lints and nothing
  type-checked, because `typecheck:ts` is a per-package task and the root is
  not one of the packages.

  `gtb sync` now emits a `//#typecheck:ts` root task and the root script
  backing it, with the `typecheck` aggregate depending on it, matching how
  `//#lint:eslint` and `//#deploy:skills` already work. No new tsconfig is
  involved: sync's root `tsconfig.json` already carries `noEmit` and an
  `include` covering root-level files.

  The gate is the root's TypeScript **sources**, not its `tsconfig.json`.
  Sync writes that file at every workspace root, so its presence says nothing
  about whether there is anything to check — and a config whose `include`
  matches no file is an error to tsc (`TS18003`), not a no-op. Discovery
  therefore gained `hasTypeScriptSources`, which reports whether a directory
  holds a TypeScript file the type-check `include` would reach.

## 0.7.0

### Minor Changes

- 6b1453b: Verify that published packages declare no private workspace dependencies

  `gtb verify` (scope `manifest`) now asserts that every install-time
  `workspace:` dependency of a published package is itself published. pnpm
  rewrites the specifier to the linked package's concrete version at pack
  time without checking that the version ever reached the registry, so a
  private workspace package ships in the tarball as a dependency no
  consumer can resolve.

  Covers `dependencies`, `peerDependencies`, and `optionalDependencies`.
  `devDependencies` are exempt (publishing strips them) as is anything
  `bundleDependencies` actually bundles — an explicit name list covers any
  field, while `true` covers `dependencies` alone, so a workspace peer or
  optional dependency stays checked.

### Patch Changes

- c897a61: Make `gtb publish` resilient to partial release failures

  A release run no longer aborts on the first problem it meets. Failures are
  collected and re-thrown together, so one package or channel can't strand the
  rest, and the run reports everything that went wrong instead of only the first
  thing.

  The skip-if-exists check now reads a single `gh release list` rather than a
  `gh release view` per package, and a failed listing raises instead of being
  read as "nothing is released" — which previously sent every package on to a
  create that could only fail. A create GitHub rejects because the tag is
  already taken now counts as released, covering both a race with the listing
  and a tag reserved by a deleted immutable release.

- 61e9e23: Split the deep-reference and Android-Termux sections of the
  `gtb-build-pipeline` skill into `references/` files, bringing `SKILL.md`
  back under the Agent Skills spec's recommended instruction-tier token
  budget.
- 582679c: Stop packing and caching stale `dist/source` content

  `compile:ts` now clears its output directory before invoking tsc. tsc doesn't
  record what it emitted and so never removes output whose source was since
  renamed or deleted — the orphan stayed behind and `pack:npm` shipped it. The
  stale `.tsbuildinfo` goes with it, since left in place it reports the removed
  files as up to date and suppresses the re-emit. The `pack:npm` docs and
  manifest are kept, as is the `compile:skills` subtree — but only while the
  package still authors a `skills/` directory, since once it doesn't that
  task no longer runs to clear what it last wrote.

  `compile:ts` also no longer declares the files `pack:npm` writes as its own
  turbo `outputs`. The overlapping glob let a `compile:ts` cache entry capture
  the stamped manifest and replay it on a hit, restoring whatever version was
  current when the entry was written. `pack:npm` now declares the `.npmignore`
  it writes, and excludes it from its own inputs alongside the other
  self-generated files.

## 0.6.0

### Minor Changes

- 78a2495: Propagate workspace dependency source changes into `typecheck:ts`,
  `lint:eslint`, and `test:vitest:*` caches

  `typecheck:ts` declared no topological edge, so a change to a workspace
  dependency's source left its consumers' type-check cache valid and CI
  replayed a stale pass. `gtb sync` now emits a scriptless `transit` node
  (`dependsOn: ["^transit"]`) and depends on it from `typecheck:ts`,
  `lint:eslint`, and every `test:vitest:*` task. It runs nothing, so
  nothing serializes; it just carries every transitive workspace
  dependency's file hashes into the consumer's task hash — including
  dependencies with no `compile:ts` script, which `^compile:ts` could
  never reach.

  `test:vitest:e2e` is included: it reads packed tarballs, but its own
  sources import fixture helpers from source-only workspace packages.
  Its `^pack` edge covers that only incidentally — for direct
  dependencies, and not at all when the workspace packs nothing.

  `transit` declares no `inputs`, so it hashes every tracked file in a
  dependency. Edits that a consumer's own `inputs` would have ignored (a
  dependency's `README.md`, for instance) now invalidate that consumer's
  cache — the trade for never replaying a stale pass.

  The test tasks' topological edge also moves from the `compile:ts` leaf to
  the `compile` aggregate, so a dependency whose output comes from another
  compile flavour (`compile:skills`) gates its consumers too.

  Re-run `gtb sync` after upgrading — `gtb verify` reports drift until
  `turbo.json` is regenerated. No package needs a `transit` script.

### Patch Changes

- de57c6b: Fix root-package paths in the generated `codecov.yml`. A single-package
  repo's sole package is the workspace root, so its path relative to the root
  is empty — component paths came out absolute (`/src/**`) and matched nothing
  in a root-relative coverage report, and its flag path was a bare `/`. Root
  components are now written repo-relative (`src/**`) and the root flag omits
  `paths` entirely, which Codecov already reads as "every file".

  `src/**` is also no longer emitted unconditionally: it appears only when the
  package has a `src/` directory, mirroring the existing `bin/` and `scripts/`
  guards. A package with none of the three falls back to its own directory
  glob, since Codecov treats an empty path list as the whole repo.

## 0.5.0

### Minor Changes

- 58c8c7c: Derive Codecov flag and component names from the unscoped package name

  `gtb sync` named `codecov.yml` flags and components after each package's
  directory basename. A basename belongs to the checkout, not the package:
  editing a single-package repo in a worktree named `myrepo.feat-x` wrote
  `flags."myrepo.feat-x"`, which CI — checked out elsewhere — regenerated as
  `myrepo`, so `gtb verify` drift-failed. Names now come from the unscoped
  `package.json` name (`@acme/utils` → `utils`), which is identical in every
  checkout. `coverage:codecov:upload` derives its `-F` flag the same way, so
  uploads keep matching the generated config.

  Repos whose package directories already match their unscoped names see no
  change. Elsewhere, re-run `gtb sync` to regenerate `codecov.yml`; the
  renamed flags start without carryforward history.

  The old duplicate-directory-basename guard is replaced by one on the
  derived names: packages that differ only by scope (`@a/utils`, `@b/utils`)
  now fail sync, while packages sharing a directory basename are allowed.

- e1b02d3: Scaffold `tsconfig.base.json` in `gtb sync` and verify its presence

  `gtb sync` generates configs that extend `./tsconfig.base.json` but
  never created it, leaving a fresh consumer silently broken. Sync now
  scaffolds the base (extending `@gtbuchanan/tsconfig/node.json`) when
  absent — never overwriting an edited variant — and `gtb verify` reports
  drift when it's missing.

### Patch Changes

- 2c55ea0: Pair jsdoc/require-asterisk-prefix with unicorn's block comment rule

  eslint-plugin-unicorn v73 adds `single-line-block-comment-style`, which
  expands one-line block comments to multiline. It deliberately stops
  short of the asterisk gutter, leaving JSDoc internals to
  eslint-plugin-jsdoc — see
  https://github.com/sindresorhus/eslint-plugin-unicorn/issues/3603.
  Enabling `jsdoc/require-asterisk-prefix` completes the pair, so `--fix`
  lands on standard gutter JSDoc. Plain block comments keep no gutter,
  mirroring the doc-vs-incidental split that `///` and `//` draw in C#.

  v73 also adds `consistent-boolean-name`. `try` joins the allowed
  prefixes: it marks an action that reports whether it succeeded, the
  established Try* idiom, which none of the default prefixes express.

## 0.4.0

### Minor Changes

- 78acd0d: `gtb publish` now creates a GitHub release for every published npm package
  (title = tag, notes = the version's CHANGELOG section), landing the release
  tag on GitHub via the API — previously `changeset publish` created tags only
  in the runner's local clone, so npm releases shipped untagged. Both release
  channels (npm and Pkl) now also pass `--target HEAD` so a local re-run tags
  the commit actually being published rather than the remote default branch.

## 0.3.0

### Minor Changes

- f0a9703: Declare `generate:*` tasks so turbo can actually run them

  `gtb sync` named every discovered `generate:*` script in the root
  `generate` aggregate's `dependsOn` but never emitted a task definition
  for it. In a monorepo turbo refuses to build the graph at all in that
  state — `Could not find "<pkg>#generate:prisma" in root turbo.json` —
  so any consumer that added a codegen script broke every `turbo run`.

  Only the package knows what its codegen reads and writes, and a task
  with no `outputs` restores nothing on a cache hit, so sync no longer
  guesses:

  - **Monorepo** — the root aggregate is emitted empty and each package
    declares its own leaves in a package configuration
    (`packages/<pkg>/turbo.json` extending `//`), where it can give them
    real `inputs`/`outputs`. `gtb verify` reports a package that has
    `generate:*` scripts but no such configuration, a leaf missing from
    `generate`'s `dependsOn`, or a leaf declaring neither `outputs` nor
    `cache: false` — without the check, a missing configuration silently
    skips generation and leaves downstream tasks reading stale files.
  - **Single-package repo** — turbo offers package configurations only
    for workspace packages, so sync declares the leaves itself with
    `cache: false`.

  Repos with no `generate:*` scripts generate the same `turbo.json` as
  before.

### Patch Changes

- c97db0a: Publish runtime dependencies as caret ranges instead of exact pins

  The `catalog:` entries backing these packages' runtime dependencies were
  exact pins, and pnpm substitutes the catalog spec verbatim at publish
  time — so consumers received hard pins that force a duplicate install
  whenever they resolve a different version of the same package. Exact
  pins remain only on root devDependencies, which are never published.

- 865b030: Fix `coverage:vitest:merge` failing under vitest 4 by overriding the
  reporter for the merge invocation (`--reporter=default`). Vitest 4
  rejects `--merge-reports` while `blob` is an active reporter, and the
  shared config enables `blob` unconditionally so the fast/slow runs can
  produce the per-bucket blobs.
- 9aac2b6: Stop generating recursive aggregate scripts in single-package repos

  `gtb sync` no longer writes the `check` / `build` / `build:ci` / `pack` /
  `test:slow` / `test:e2e` / `coverage:merge` root aliases when the root is
  the lone package. There, turbo resolves the aggregate to the root script,
  which re-invokes turbo, and the run aborts on turbo's
  `recursive_turbo_invocations` guard. Dispatch aggregates directly instead
  (`gtb turbo run check`); the leaf scripts, which call `gtb task`, are
  unchanged.

  `gtb verify` now reports a root script that shadows an aggregate so repos
  synced before this change learn which scripts to delete.

- a48285d: Fix `gtb sync`/`gtb verify` disagreeing on tsconfigs in single-package repos

  When the workspace root is itself the lone package, the root and
  per-package tsconfig layers of the sync plan target the same
  `tsconfig.json` / `tsconfig.build.json`. The package layer won, writing an
  `extends` of `../../tsconfig.base.json` that resolves outside the repo
  (`TS5083`), and `verify` reported drift against whichever layer it
  compared — so it could never pass, leaving the `Config Check` job
  permanently red.

  The plan now collapses layers that land on the same file, keeping the
  root layer's `extends` while folding in the package layer's
  `compilerOptions` and `include`. Package `extends` paths are also derived
  from the package's actual depth below the root instead of assuming a
  `packages/<name>` layout, so a package nested one level deep resolves
  correctly too.

## 0.2.1

### Patch Changes

- 9ff09c7: Fix `gtb` crashing on startup when TypeScript 7 is the resolved compiler

  `tsconfig-gen` resolved a package's build `include` through the classic
  `typescript` compiler API (`ts.sys`, `ts.readConfigFile`,
  `ts.parseJsonConfigFileContent`). TypeScript 7 restructured its npm package so
  those are no longer exposed from the main entry, leaving `ts.sys` undefined and
  crashing every `gtb` command at module load. The build `include` is now read
  with `get-tsconfig`, which mirrors tsc's `extends` resolution — relative paths
  and node_modules package specifiers alike — without depending on the
  `typescript` package. `typescript` remains a peer dependency for the
  `tsc`-backed `compile:ts` / `typecheck:ts` tasks.

## 0.2.0

### Minor Changes

- 53d0534: Add `gtb version` and fold npm publishing into `gtb publish`

  `gtb version` runs `changeset version` then a `manifest`-scoped sync in one
  process, so any regenerated native manifest (e.g. a Pkl `PklProject`) lands in
  the same changesets version commit/PR. CD passes it as changesets/action's
  `version` command — the chaining lives in `gtb` because the action splits its
  `version` input on whitespace and execs it without a shell, so a `&&` chain is
  passed to changesets as bogus args.

  `gtb publish` now runs `changeset publish` (npm) before dispatching the non-npm
  channels, making it the single publish command for a release. Both halves stay
  idempotent and no-op when the workspace ships no such package.

### Patch Changes

- 02e25ff: Drop hk batching/diff workarounds fixed upstream in hk 1.47

  hk 1.47 made auto-batching respect the platform command-line limit
  (cmd.exe on Windows) and added a no-merge-base fallback for ref diffs,
  so the local workarounds are no longer needed:

  - `@gtbuchanan/hk-config`: drop the `batchFiles` primitive and the
    per-step `batch` wiring from `fileHygiene` — hk auto-batches under the
    arg limit on its own.
  - `@gtbuchanan/cli`: `gtb hk all` no longer sets `HK_BATCH`, and
    `gtb hk base` hands the range to hk as `--from-ref=<base> --to-ref=HEAD`
    instead of pre-computing the changed-file list.

- d8f16ea: Ship README and LICENSE in published npm tarballs

  `pack:npm` now copies each package's `README.md` and the workspace-root
  `LICENSE` into `dist/source/` (the directory `publishConfig.directory`
  redirects publishing to), and the published `package.json` carries a
  `license` field. A package-level `README`/`LICENSE`/`license` overrides the
  shared root one. Re-publishes every package so the first release's missing
  docs are corrected.

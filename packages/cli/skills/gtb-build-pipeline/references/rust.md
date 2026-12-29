# Running a Cargo workspace through turbo

turbo discovers the crates of a Cargo workspace as packages of their own, beside the JavaScript ones, behind its `experimentalCargoWorkspaces` future flag. `gtb sync` turns the flag on whenever the repository root's `Cargo.toml` declares a virtual workspace: a `[workspace]` with no `[package]`. A `Cargo.toml` in a package directory turns on nothing, since turbo reads the workspace from the root alone.

turbo also needs:

- `cargo` and `rustc` on PATH wherever turbo runs, and `cargo` wherever `gtb sync` or `gtb verify` runs, since both read the crates from `cargo metadata`.
- turbo 2.10.13 or later. Earlier releases stop hashing Cargo's environment for the workspace package's `lint` once gtb replaces its command, so it replays results cached under another `RUSTFLAGS`.
- A `[workspace.metadata]` `name`, which names the workspace package in turbo's graph. It shares one namespace with every crate and every JavaScript package.
- A root `Cargo.lock`.
- `/target` in the root `.gitignore`, as `cargo new` writes it. The workspace package's directory is the root, so turbo would otherwise hash each run's own build output and never hit the cache.

`gtb verify` fails where turbo would refuse the workspace or its Cargo tasks: without a metadata `name`, every turbo run fails, JavaScript tasks included, and without a `Cargo.lock` every Cargo task fails, since turbo runs each with `--locked`. It also fails on a root `Cargo.toml` holding a `[package]` beside its `[workspace]`, which turbo doesn't discover, so no Cargo task would run: move the root crate into a member. And it fails on a Cargo workspace in a single-package repository whose root has tasks of its own: turbo treats the repository as a monorepo once Cargo support is on, so the root's own lint, type-check and tests would resolve to the crates and stop running. Move the JavaScript package under a `pnpm-workspace.yaml` package glob.

Path dependencies give turbo the edges between crates, with nothing to declare.

## Cargo tasks under gtb's aggregates

turbo runs a Cargo command for every task whose name it recognises, and three of those names are gtb aggregates:

| Aggregate | On a crate                                                                               | On the workspace package                                |
| --------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `lint`    | `cargo clippy --package=… --all-targets -- -D warnings`                                  | `cargo clippy --workspace --all-targets -- -D warnings` |
| `check`   | `cargo check --package=…`                                                                | `cargo check --workspace`                               |
| `build`   | `cargo build --release --package=…` with a binary target, else `cargo build --package=…` | none                                                    |

An unfiltered run takes the workspace package's command; `--filter` and `--affected` take each crate's. gtb replaces turbo's own clippy command for the workspace package, which turbo keys by the metadata `name`, and for each member crate `cargo metadata` lists, the same command turbo reads the crates from: turbo's lints libraries and binaries alone and exits 0 on a warning, so test code went unlinted and clippy never failed CI. Each crate takes the workspace's flags, so a filtered run rejects what CI's unfiltered `build:ci` rejects. The crates are listed in the generated `turbo.json`, so adding or renaming one fails `gtb verify` until `gtb sync` runs. Where `cargo metadata` fails, as where cargo isn't on PATH, `gtb verify` reports it and each crate keeps turbo's clippy. Covering every target compiles benches too, which `cargo test` skips, so a bench needing nightly features fails `lint` on a stable toolchain: pin nightly in `rust-toolchain.toml` or put the bench behind a Cargo feature. turbo runs these even where `turbo.json` declares no such task, but only a declared `check` waits on `lint`, so `gtb sync` declares both for a Cargo workspace whether or not a JavaScript leaf feeds them. `check` therefore runs `cargo check` after clippy has already type-checked the same code, `build:ci` included. Clippy shares dependency artifacts with `cargo check`, so the repeat covers only the workspace's own crates.

Never make a Cargo task depend on its own `^` task (`test` on `^test`): the workspace package depends on every crate, so an unfiltered run would then run each crate's command and the workspace-wide one too.

## Packaging crates under `pack`

`pack` waits on `pack:cargo`, which runs `gtb task pack:cargo` on the workspace package. The leaf runs `cargo package --locked --allow-dirty --registry crates-io` with a `--package` for every member crate bound for crates.io. cargo verifies each crate's `.crate` archive by building it as crates.io would serve it, so a file `include` leaves out, a dependency that resolves only through its path, or a build script that edits sources fails `build:ci` rather than a publish. The verify build downloads the crates' dependencies from crates.io, as any build does.

cargo writes the archives into its target directory, which config can move and which keeps every version it ever packaged. The leaf empties `dist/packages/cargo/` and copies only the current version of each crate there. That directory is the task's turbo output, so a cache hit restores it, and `ci.yml` uploads it in the `packages` artifact.

The crates go through one run, never one crate at a time, since only then does cargo serve a sibling crates.io doesn't hold yet from the archive it just built. That needs Cargo 1.90 or later. A crate declaring `publish = false` stays out, since cargo refuses to package a path dependency without a `version`, as an internal crate's may be, and so does one whose `publish` list leaves out `crates-io`, since gtb publishes to crates.io alone. `--registry` is what lets one run cover crates whose `publish` lists differ, which cargo otherwise refuses. `--allow-dirty` packages the working tree, which is what turbo hashes, where cargo would otherwise refuse uncommitted changes. With no crate to package, or where `cargo metadata` failed, the task runs nothing.

`pack:cargo` is gtb's name, which turbo maps to no Cargo command, so turbo hashes none of Cargo's environment for it the way it does for `lint` and `test`. The task names the variables that change what cargo builds instead: `RUSTFLAGS`, `RUSTDOCFLAGS`, `CARGO_ENCODED_RUSTFLAGS`, `RUSTC`, `RUSTC_WRAPPER`, `RUSTUP_TOOLCHAIN` and the `CARGO_BUILD_*`, `CARGO_PROFILE_*` and `CARGO_TARGET_*` families. Paths that differ between machines, such as `CARGO_HOME`, stay out, since they'd only split the cache between CI and CD. The toolchain's own version is hashed only through the files that pin it, since the workspace package hashes every file in the repository, so pin it in one, as `rust-toolchain.toml` or mise's config does.

## Archiving binaries under `pack`

A crate ships its binaries as archives by declaring `[package.metadata.gtb.binaries]` in its own `Cargo.toml`, apart from `publish`:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"] # optional; defaults to every [[bin]]
include = ["my-tool.schema.json"]
```

`pack` then waits on `pack:binaries`, which runs `gtb task pack:binaries` on the workspace package. The leaf runs `cargo build --release --locked` with a `--package` for every crate declaring the table and a `--bin` for each binary it archives, reads the host target from `rustc -vV`, and writes `<crate>-<version>-<target>.zip` on a Windows target and `.tar.gz` on every other to `dist/packages/binaries/`. Each archive holds the binaries and then the `include` files at its root. `include` lists files checked into the crate, relative to it, since the leaf generates none. Every entry is dated to 1980 and given a Unix mode, so a binary extracted from either format stays executable and the same files give the same bytes.

The leaf empties `dist/packages/binaries/` first, so a version bump leaves only the current version's archives, and the directory is the task's turbo output, so a cache hit restores it. A table naming a binary the crate doesn't build, on a crate with no binary target, with an `include` path outside the crate, or of a shape gtb can't read fails the task with every crate's reason. So does a binary whose required features are off, or one a configured `build.target` builds elsewhere. It hashes Cargo's environment as `pack:cargo` does, and builds for the host alone, so the targets that ship are the ones CI has a runner for.

## Rust tests under `check`

`check` also waits on turbo's own `test` task. Unfiltered, it runs `gtb task test:cargo` on the workspace package, which runs `cargo llvm-cov --workspace --locked --lcov`; under `--filter` or `--affected` it runs `cargo test --package=…` for each crate, with no coverage. That covers unit, integration and doc tests alike. gtb does not split Rust tests into fast and slow buckets: every test runs under `check`, and an expensive one can opt out the way libtest provides, with `#[ignore]`, which `cargo test -- --ignored` runs.

`test` is a global task name, so a JavaScript package's own `test` script would join `check` too, without the `transit` and `^compile` edges gtb's own test leaves carry, and a bare `vitest` would sit in watch mode. `gtb verify` fails on any package holding one beside a root Cargo workspace: rename the script, or run its tests through a gtb leaf.

## Rust coverage

The workspace package's `test` writes lcov coverage to `dist/coverage/cargo/lcov.info`, which an editor's lcov viewer reads and `cargo llvm-cov report --html` turns into an HTML report from the same run's profile data. The report is declared for the Codecov upload, so CI uploads it under the workspace's metadata `name` as its flag, and it's a cached output, so a cache hit restores it for that upload. `test` also runs under `coverage:merge`, so CI's Coverage Merge job, which replays each test from cache, restores the report beside the merged Vitest coverage. The task keeps turbo's built-in `test` name, since turbo hashes the Rust toolchain and Cargo's environment only for the names it maps to Cargo.

Coverage needs cargo-llvm-cov and rustup's `llvm-tools-preview` component wherever `check` runs. With mise, pin `cargo-llvm-cov` and `rust = { version = "…", components = "llvm-tools-preview" }`. Without them `test:cargo` fails with an install hint rather than running the tests uncovered, which would leave Codecov's numbers stale. On Android it runs plain `cargo test` instead: Termux's `rust` package can't run instrumented binaries ([termux/termux-packages#34019](https://github.com/termux/termux-packages/issues/34019)), so opt the two tools out there with mise's `disable_tools`.

## Release builds of binary crates

`build` on a crate with a binary target runs `cargo build --release --locked --package=…`, cached with each binary under the target directory's `release/` as its outputs, so `gtb turbo run build --filter=<crate>` leaves an optimized binary to install and replays it from cache when nothing changed. gtb takes the binaries and the target directory from `cargo metadata`, so a `build.target-dir` moved in the repository's `.cargo/config.toml` is followed. A `CARGO_TARGET_DIR` set when the build runs but not when `gtb sync` ran leaves the outputs pointing elsewhere: the build still succeeds, and turbo caches no binary. A target directory outside the repository gets no release build, since turbo can't cache from there.

The override keeps turbo's own `build` name, since turbo hashes the Rust toolchain and Cargo's environment only for the task names it maps to Cargo: under a task of gtb's own, a binary built with one `RUSTFLAGS` would replay under another. The crate's `build` keeps the `build` aggregate's edges, so it runs after the crate's `check`, its clippy and tests included. `build` sits under neither `check` nor `build:ci`, so neither compiles for release.

A crate without a binary target keeps turbo's dev `build`, which stays uncached: a library leaves nothing to restore.

## Publishing crates to crates.io

`gtb publish` publishes each member crate of the root Cargo workspace whose version crates.io lacks, then creates a `<crate>@<version>` GitHub release for it, with the notes taken from the crate's own `CHANGELOG.md` where one holds that version. A crate with `publish = false` is skipped, and so is one whose `publish` list leaves out `crates-io`, with a log line naming its registries, since gtb publishes to crates.io alone. gtb reads which versions crates.io holds from its sparse index, so a re-run publishes only what a failed one left behind and backfills the missing releases.

The crates go out in one `cargo publish --locked --no-verify --registry crates-io --package=…` run, which orders them by their dependencies and waits for each to reach the index before publishing the crates that depend on it. A crate that fails stops the run, since its dependents can't publish without it. That needs Cargo 1.90 or later. `--no-verify` skips cargo's build of each archive, which [`pack:cargo`](#packaging-crates-under-pack) already ran, so a publish fails only on what concerns publishing.

cargo publishes only an archive it builds itself, so before that run gtb builds the pending crates' archives as `cargo publish` will, with `cargo package --no-verify` and no `--allow-dirty`, and compares each with the one `pack:cargo` left in `dist/packages/cargo/`. cargo builds an archive byte for byte the same from the same commit, `Cargo.lock` and toolchain, so a difference means something changed between the two, and gtb publishes none of the pending crates, naming each that differs, as it does one `pack` left no archive for. Run `pack` before `gtb publish`, as `cd.yml` does. The crates crates.io already holds still get their releases.

The version published is whatever each crate's `Cargo.toml` declares, which [`gtb version`](#versioning-crates-with-changesets) bumps.

Every crate without `publish = false` is published, as every npm package that isn't `private` is, so mark each crate the repository keeps to itself.

gtb authenticates cargo only when a crate is pending. A `CARGO_REGISTRY_TOKEN` in the environment wins. Otherwise, on a GitHub Actions job granted `id-token: write`, gtb trades a job OIDC token for one from crates.io's trusted publishing and revokes it when cargo finishes. Configure a trusted publisher for each crate on crates.io, and publish a crate's first release by hand, since trusted publishing covers only a crate that already exists. Anywhere else cargo falls back to `cargo login`'s credentials. crates.io trusts no OIDC issuer but GitHub's, so CD on Forgejo passes `cd.yml`'s `CARGO_REGISTRY_TOKEN` secret.

## Versioning crates with changesets

A changeset releases a member crate of the root Cargo workspace by its name, as it does an npm package, and `gtb version` applies it: the crate's `[package]` version moves, as do the requirements on it in the crates that depend on it by path, `[dev-dependencies]`, `[target.<cfg>]` tables and the root's `[workspace.dependencies]` included, keeping each requirement's operator. Its `CHANGELOG.md` gets the entry, and `cargo update --workspace` then moves the members' entries in `Cargo.lock`, and no third-party one. It reads the registry index for the rest, so the version job needs network access to the registries the lockfile names. Every other byte of each manifest stays as it was.

changesets versions only `package.json` packages, so gtb hands it each crate as one, staged outside the repository and written back once changesets has applied the release. That makes changesets' rules the crates' rules: a dependent whose requirement a release leaves is released too, a `[dev-dependencies]` one only has its requirement moved, a crate with `publish = false` counts as private, and `fixed`, `linked` and `ignore` in `.changeset/config.json` can name crates for `gtb version`.

`gtb changeset check` counts a crate as changed when the pull request touches a file under its directory that `changedFilePatterns` in `.changeset/config.json` counts, matched relative to the crate as for an npm package, so a crate change needs a changeset like any other. A pattern such as `!tests/**` written for npm's `test/` doesn't cover Cargo's `tests/`, so add one where crate tests shouldn't count. A file belongs to the deepest package holding it, crate or npm, so an edit to a nested crate counts against that crate alone.

The root's `[workspace]` tables lie outside every crate's directory, so the check reads them separately, as it does a pnpm catalog: it diffs them between HEAD and its merge base with the base ref, and fails for each published crate inheriting an added or changed entry that no changeset releases, since cargo writes what a crate inherits into the manifest it publishes. It reads three tables:

- `[workspace.dependencies]`, inherited through `workspace = true` under `[dependencies]`, `[build-dependencies]` or their `[target.<cfg>]` tables. Under `[dev-dependencies]` it doesn't count, since a dev-dependency reaches no one depending on the crate. A change to an entry's requirement, features or source counts, and `dep = "1"` rewritten as `dep = { version = "1" }` doesn't.
- `[workspace.package]`, each field inherited through `<field>.workspace = true`, such as `rust-version` or `license`. `version` doesn't count, since `gtb version` can't bump it.
- `[workspace.lints]`, inherited whole through `lints.workspace = true`, so any change to it counts.

A `Cargo.lock` change isn't counted, as a `pnpm-lock.yaml` one isn't: an update within the declared requirement touches only the lockfile.

Only gtb sees the crates. The changesets CLI reads `package.json` packages alone, so `changeset add` lists no crate: write a crate's changeset by hand. The CLI also warns about a crate named in `fixed`, `linked` or `ignore` wherever it reads the config, `changeset publish` under `gtb publish` included.

A crate sharing a name with an npm package of the workspace fails every run, since changesets releases by name alone. A release that would move a crate gtb can't version fails before writing anything, naming each reason, and a release that leaves the crate alone goes ahead:

- a crate taking its version from the workspace (`version.workspace = true`), or declaring none
- a crate another member requires in a form other than one caret, tilde or exact version, such as `">=0.1, <0.3"`

A path dependency without a version reaches no registry, so changesets never sees it.

## Caching Cargo tasks

turbo disables caching for every Cargo task wherever Cargo config exists outside the repository, such as a `~/.cargo/config.toml`, because it cannot hash that config. `gtb sync` sets `cache: true` on `check`, `lint` and `test` to restore it, which trusts out-of-repository config not to change what a task produces.

Most user-level settings don't: `build.rustc-wrapper` (sccache), `build.jobs`, `[net]`, `[http]` and registry credentials. These do, and after a change to one turbo replays results built under the old value until the task's inputs change or the run passes `--force`:

- an `[alias]` named after an external subcommand, such as `clippy`, which cargo runs in its place (an alias named after a built-in such as `check` is ignored)
- `build.rustflags`, and `rustflags` under `[target.<triple>]`
- `[target.<triple>]` `linker`, and `runner`, which `cargo test` runs every test binary through
- `[profile.*]`
- `build.target` and `build.target-dir`

Keep such settings in the repository's own `.cargo/config.toml`, which turbo hashes, or set them through environment variables (`RUSTFLAGS`, `CARGO_BUILD_TARGET`), which turbo already hashes for Cargo tasks.

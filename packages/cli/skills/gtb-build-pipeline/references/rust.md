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

| Aggregate | On a crate                                                                               | On the workspace package                      |
| --------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- |
| `lint`    | `cargo clippy --package=… --all-targets -- -D warnings`                                  | `rustc --version`, after each crate's `lint`  |
| `check`   | `cargo check --package=…`                                                                | `rustc --version`, after each crate's `check` |
| `build`   | `cargo build --release --package=…` with a binary target, else `cargo build --package=…` | none                                          |

Every run takes each crate's own command. turbo would give an unfiltered run the workspace package's command instead, and that package's directory is the repository root, so editing one crate would rerun the whole workspace's clippy, check and tests. gtb overrides the workspace package's `lint`, `check` and `test`, which turbo keys by the metadata `name`, with a command that does nothing (`rustc --version`, since `true` doesn't exist on Windows) and depends on the same task in each crate, so a crate edit reruns only that crate's tasks and those of the crates depending on it, each cached on its own. With a turbo cache shared across machines, the crates that didn't change are hits. On a cold run, the crates' cargo processes wait on each other for the target directory's lock, which costs a little over one workspace-wide process.

gtb replaces turbo's own clippy command for each member crate `cargo metadata` lists, the same command turbo reads the crates from: turbo's lints libraries and binaries alone and exits 0 on a warning, so test code went unlinted and clippy never failed CI. The crates are listed in the generated `turbo.json`, so adding or renaming one fails `gtb verify` until `gtb sync` runs. Where `cargo metadata` fails, as where cargo isn't on PATH, `gtb verify` reports it and each crate keeps turbo's clippy. Covering every target compiles benches too, which `cargo test` skips, so a bench needing nightly features fails `lint` on a stable toolchain: pin nightly in `rust-toolchain.toml` or put the bench behind a Cargo feature. turbo runs these even where `turbo.json` declares no such task, but only a declared `check` waits on `lint`, so `gtb sync` declares both for a Cargo workspace whether or not a JavaScript leaf feeds them. `check` therefore runs `cargo check` after clippy has already type-checked the same code, `build:ci` included. Clippy shares dependency artifacts with `cargo check`, so the repeat covers only the workspace's own crates.

The workspace package's tasks can depend on their own `^` task only because their command does nothing. Never give a Cargo task with a real command on the workspace package that edge (`test` on `^test`): the workspace package depends on every crate, so a run would then do each crate's work and the workspace-wide work too.

## Rust tests under `check`

`check` also waits on turbo's own `test` task, which runs `cargo test --package=…` in each crate, through the workspace package's `test` in an unfiltered run. That covers unit, integration and doc tests alike. gtb does not split Rust tests into fast and slow buckets: every test runs under `check`, and an expensive one can opt out the way libtest provides, with `#[ignore]`, which `cargo test -- --ignored` runs.

`test` is a global task name, so a JavaScript package's own `test` script would join `check` too, without the `transit` and `^compile` edges gtb's own test leaves carry, and a bare `vitest` would sit in watch mode. `gtb verify` fails on any package holding one beside a root Cargo workspace: rename the script, or run its tests through a gtb leaf.

## Release builds of binary crates

`build` on a crate with a binary target runs `cargo build --release --locked --package=…`, cached with each binary under the target directory's `release/` as its outputs, so `gtb turbo run build --filter=<crate>` leaves an optimized binary to install and replays it from cache when nothing changed. gtb takes the binaries and the target directory from `cargo metadata`, so a `build.target-dir` moved in the repository's `.cargo/config.toml` is followed. A `CARGO_TARGET_DIR` set when the build runs but not when `gtb sync` ran leaves the outputs pointing elsewhere: the build still succeeds, and turbo caches no binary. A target directory outside the repository gets no release build, since turbo can't cache from there.

The override keeps turbo's own `build` name, since turbo hashes the Rust toolchain and Cargo's environment only for the task names it maps to Cargo: under a task of gtb's own, a binary built with one `RUSTFLAGS` would replay under another. The crate's `build` keeps the `build` aggregate's edges, so it runs after the crate's `check`, its clippy and tests included. `build` sits under neither `check` nor `build:ci`, so neither compiles for release.

A crate without a binary target keeps turbo's dev `build`, which stays uncached: a library leaves nothing to restore.

## Caching Cargo tasks

turbo disables caching for every Cargo task wherever Cargo config exists outside the repository, such as a `~/.cargo/config.toml`, because it cannot hash that config. `gtb sync` sets `cache: true` on `check`, `lint` and `test` to restore it, which trusts out-of-repository config not to change what a task produces.

Most user-level settings don't: `build.rustc-wrapper` (sccache), `build.jobs`, `[net]`, `[http]` and registry credentials. These do, and after a change to one turbo replays results built under the old value until the task's inputs change or the run passes `--force`:

- an `[alias]` named after an external subcommand, such as `clippy`, which cargo runs in its place (an alias named after a built-in such as `check` is ignored)
- `build.rustflags`, and `rustflags` under `[target.<triple>]`
- `[target.<triple>]` `linker`, and `runner`, which `cargo test` runs every test binary through
- `[profile.*]`
- `build.target` and `build.target-dir`

Keep such settings in the repository's own `.cargo/config.toml`, which turbo hashes, or set them through environment variables (`RUSTFLAGS`, `CARGO_BUILD_TARGET`), which turbo already hashes for Cargo tasks.

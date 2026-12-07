---
'@gtbuchanan/cli': minor
---

Run a root Cargo workspace's crates through turbo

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

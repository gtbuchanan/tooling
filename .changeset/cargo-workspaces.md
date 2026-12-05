---
'@gtbuchanan/cli': minor
---

Run a root Cargo workspace's crates through turbo

`gtb sync` turns on turbo's `experimentalCargoWorkspaces` flag when the
repository root's `Cargo.toml` declares a virtual workspace, so `lint`, `check`
and `build` run clippy, `cargo check` and `cargo build` on its crates. It also
sets `cache: true` on `check` and `lint`, since turbo otherwise leaves every
Cargo task uncached wherever Cargo config exists outside the repository. Keep
settings that change build output, such as `rustflags`, in the repository's own
`.cargo/config.toml`. Run `gtb sync` to update `turbo.json`.

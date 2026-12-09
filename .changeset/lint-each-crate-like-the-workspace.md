---
'@gtbuchanan/cli': patch
---

Lint each Cargo crate with the workspace's clippy flags

A crate's own `lint` task ran turbo's built-in clippy, which skips test
targets and passes on warnings, so a turbo run filtered to one crate accepted
code that the workspace's `lint`, and CI with it, rejected. `gtb sync` now
generates an override for every member crate `cargo metadata` lists, running
`cargo clippy --package=<crate> --locked --all-targets -- -D warnings`. Run
`gtb sync` to add them, and again when a crate is added or renamed.

In a root Cargo workspace, `gtb sync` and `gtb verify` now run
`cargo metadata`, so cargo has to be on PATH wherever they run. Where it
fails, `gtb verify` reports why and each crate keeps turbo's clippy.

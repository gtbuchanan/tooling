---
'@gtbuchanan/cli': minor
---

Publish Cargo crates to crates.io from `gtb publish`

`gtb publish` now publishes each member crate of a root virtual Cargo
workspace, a `[workspace]` with no `[package]`, whose version crates.io lacks,
in dependency order through one `cargo publish` run, then creates a
`<crate>@<version>` GitHub release for it. Crates with `publish = false` are
skipped. When a crate is pending, gtb authenticates cargo through crates.io's
trusted publishing on a GitHub Actions job granted `id-token: write`, or from
`CARGO_REGISTRY_TOKEN` where it is set. The version is whatever `Cargo.toml`
declares, since changesets doesn't version crates. Needs Cargo 1.90 or later.

`cargo publish` builds each crate's archive afresh, so `gtb publish` first
checks that it builds the same bytes as the archive `pack` verified, and
publishes nothing where one differs or is missing. Run `pack` first, as
`cd.yml` does.

A repository whose crates were never meant for crates.io must set
`publish = false` on each, or `gtb publish` tries to publish them.

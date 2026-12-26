---
'@gtbuchanan/cli': minor
'@gtbuchanan/github-workflows': minor
---

Package and verify a Cargo workspace's crates under `pack`

`pack` now runs `pack:cargo`, which runs `cargo package` over every member
crate bound for crates.io, so a crate whose archive doesn't build fails CI
instead of its publish. Crates with `publish = false`, or a `publish` list that
leaves out crates.io, are left out. Needs Cargo 1.90 or later.

Each crate's archive lands in `dist/packages/cargo/`, which `ci.yml` uploads in
its `packages` artifact beside the npm tarballs.

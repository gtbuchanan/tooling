---
'@gtbuchanan/github-workflows': minor
---

Cache Cargo dependency builds in CI

On a turbo miss, `turbo-run` restores a root Cargo workspace's dependency
builds through `Swatinem/rust-cache`. Forgejo needs runner v13.2.2 or later.

After upgrading, Rust tasks miss turbo's cache once, since `turbo-run` now
sets `CARGO_INCREMENTAL=0`, and `mise-setup` misses its cache once.

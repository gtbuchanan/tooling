---
'@gtbuchanan/github-workflows': minor
---

Pass a crates.io token to CD's publish step

`cd.yml` takes an optional `CARGO_REGISTRY_TOKEN` secret and hands it to
`gtb publish`, for publishing crates off github.com, where crates.io's trusted
publishing is unavailable. On github.com `gtb publish` gets its token through
trusted publishing, which each crate configures on crates.io.

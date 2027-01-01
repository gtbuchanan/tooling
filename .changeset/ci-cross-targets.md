---
'@gtbuchanan/github-workflows': minor
---

Add a cross-targets input to ci.yml

The first `os` label, which has to run Linux, cross-builds binary archives for
each target the input lists and uploads them with its own, so a caller can drop
macOS from `os` and still release macOS archives. The caller pins
cargo-zigbuild, zig and rustup's standard library for each target in mise, and
needs a `@gtbuchanan/cli` whose `pack:binaries` reads `GTB_BINARY_TARGETS`.

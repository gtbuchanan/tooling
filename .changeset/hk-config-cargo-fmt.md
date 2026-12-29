---
'@gtbuchanan/hk-config': minor
---

Add `cargo-fmt` to `recommended`

`Rust.cargoFmt` runs hk's `cargo_fmt` builtin over each changed Rust file's
crate. It needs cargo and rustfmt on PATH wherever Rust files change, and a
repository whose own `hk.pkl` already defines a `cargo-fmt` step can drop it.

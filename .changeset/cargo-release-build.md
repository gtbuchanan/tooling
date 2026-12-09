---
'@gtbuchanan/cli': patch
---

Build each binary Cargo crate for release, cached

turbo's `build` on a Cargo crate ran a plain dev `cargo build`, uncached, so a
repository installing its binaries had to build them outside turbo. `gtb sync`
now overrides `build` for every crate with a binary target to run
`cargo build --release --locked --package=<crate>`, cached with its binaries
under the target directory's `release/` as outputs, and the target directory
follows a moved `build.target-dir`. Run `gtb sync` to add the overrides.

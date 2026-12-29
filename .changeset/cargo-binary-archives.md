---
'@gtbuchanan/cli': minor
---

Archive a crate's binaries for the host target under `pack`

A crate declaring `[package.metadata.gtb.binaries]` gets
`<crate>-<version>-<target>.tar.gz`, or `.zip` on Windows, in
`dist/packages/binaries/` from the new `pack:binaries` task. `bins` picks the
binaries, every `[[bin]]` by default, and `include` lists checked-in files to
pack beside them.

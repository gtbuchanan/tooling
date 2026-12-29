---
'@gtbuchanan/cli': minor
---

Archive a crate's binaries for the host target under `pack`

A crate declaring `[package.metadata.gtb.binaries]` gets
`<crate>-<version>-<target>.tar.gz`, or `.zip` on Windows, in
`dist/packages/binaries/` from the new `pack:binaries` task. `bins` picks the
binaries, every `[[bin]]` by default, and `include` lists checked-in files to
pack beside them.

`gtb publish` attaches a crate's archives from there to its
`<crate>@<version>` release, with a `SHA256SUMS` beside them, and fails the
release of a crate that ships archives but has none to attach, which then
stays off crates.io too. A crate whose release already exists needs none. A
crate that ships archives gets its release even with `publish = false`.

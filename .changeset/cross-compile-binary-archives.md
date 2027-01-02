---
'@gtbuchanan/cli': major
---

Archive a crate's binaries for the targets its table declares

`[package.metadata.gtb.binaries]` now requires `targets`, the rustc target
triples to archive for, and `pack` waits on a `pack:cargo:<target>` task for
each in place of `pack:binaries`. Add `targets` to every table, listing the
host target to keep today's archive, and rename any reference to
`pack:binaries`. Each target builds with cargo-zigbuild, the host's own
included, so a Linux runner builds the macOS archives and a static
`aarch64-unknown-linux-musl` one. `*-windows-msvc` and `*-linux-android`
targets build with cargo, on a host of that target alone. The machine needs
`cargo-zigbuild`, `zig` and rustup's standard library for each target.

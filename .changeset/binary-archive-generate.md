---
'@gtbuchanan/cli': minor
---

Generate a binary archive's files with the crate's own binaries

`[[package.metadata.gtb.binaries.generate]]` takes a `build` command naming
one of the crate's `[[bin]]` targets, archived or not, and the `artifacts` it
produces. `pack:binaries` builds and runs it after the release build, writing
its stdout to a sole artifact, and packs each artifact beside the binaries, so
a file such as a manifest no longer has to be committed and kept in step.

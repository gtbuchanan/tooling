---
'@gtbuchanan/github-workflows': minor
---

Upload each Build leg's binary archives as `binaries-<os>`

Every Build leg uploads what `pack:binaries` archived for its host target, and
Build (android) uploads `binaries-android`. A repository with no crate shipping
binary archives uploads nothing.

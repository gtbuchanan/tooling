---
'@gtbuchanan/github-workflows': minor
---

Attach every CI leg's binary archives to the crates' releases

CD's Publish job downloads each `binaries-*` artifact from the run into
`dist/packages/binaries/`, so `gtb publish` releases a binary for every target
CI built.

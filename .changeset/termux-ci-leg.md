---
'@gtbuchanan/github-workflows': minor
---

Add an opt-in Android build to the CI workflow

`ci.yml`'s `termux` input adds `Build (android)`, which runs `build:ci` through
`gtb termux run`. It needs a `@gtbuchanan/cli` that has the command.

---
'@gtbuchanan/github-workflows': minor
---

Add an opt-in Android build to the CI workflow

`ci.yml`'s `termux` input adds `Build (android)`, which runs `build:ci` in a
Termux userland on an arm64 runner through `gtb termux run` and uploads its
coverage to Codecov with the other legs. `termux-packages` and `termux-setup`
pass extra packages and a setup script through. The caller must depend on a
`@gtbuchanan/cli` that has `gtb termux run`.

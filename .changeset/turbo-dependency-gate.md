---
'@gtbuchanan/cli': minor
---

Generate turbo config only where the root depends on turbo

`gtb sync` and `gtb verify` now leave `turbo.json` and the package scripts
alone in a repository that builds with gtb but doesn't depend on `turbo`, the
CLI's optional peer. To keep them, add `turbo` to the root `devDependencies`.

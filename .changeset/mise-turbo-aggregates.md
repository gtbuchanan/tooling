---
'@gtbuchanan/cli': minor
---

Generate mise aggregates over turbo and the repository's own tasks

`gtb sync` adds `check`, `build:ci`, `build`, `test:slow` and `test:e2e` to the
mise fragment, except any the repository defines itself. Each runs the
repository's own tasks named into its categories (`lint:*`, `test:*:fast` and
the like), then, in a turbo build, `gtb turbo run` on its namesake.

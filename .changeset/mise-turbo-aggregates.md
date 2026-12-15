---
'@gtbuchanan/cli': minor
---

Generate mise tasks that run turbo's aggregates

In a turbo build, `gtb sync` adds `check`, `build:ci`, `build`, `test:slow`
and `test:e2e` to the mise fragment, each running `gtb turbo run`, except any
the repository defines itself.

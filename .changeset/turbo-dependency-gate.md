---
'@gtbuchanan/cli': major
---

Generate turbo config only where the root depends on turbo

In a repository that builds with gtb but doesn't depend on `turbo`, `gtb sync`
no longer maintains `turbo.json` or the package scripts. Add `turbo` to the
root `devDependencies` to keep them. A monorepo whose packages have tasks
needs it: `gtb verify` reports one without it, since only turbo runs them.

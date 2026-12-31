---
'@gtbuchanan/cli': patch
'@gtbuchanan/github-workflows': minor
---

Remove `turbo-run`'s cache check

`turbo-run` no longer dry-runs turbo through `pnpm dlx` to skip `pnpm install`
on a full cache hit. The check cost more than the install it skipped, and on
Windows its `pnpm dlx` left an entry in the cached pnpm store that failed
`pnpm store prune` on the next restore. turbo now runs from `node_modules`.

Breaking: `turbo-run`'s `cache-hit` output and the `pnpm-resolve-pinned` action
are removed. Drop any step reading either.

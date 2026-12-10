---
'@gtbuchanan/cli': patch
---

Run gtb through the repository's own package manager from mise tasks

The generated hk mise tasks ran gtb with `pnpm exec` in any repository
depending on `@gtbuchanan/cli`, which fails where npm, yarn or bun installed
it. gtb now detects the package manager from the lockfile or the
`packageManager` and `devEngines` fields, and runs gtb through it, such as
with `npx gtb` for npm. Run `gtb sync` to regenerate the tasks.

---
'@gtbuchanan/cli': patch
---

Run `gtb version` and `gtb changeset check` through changesets' libraries

Both commands now call changesets' library packages instead of spawning the
`changeset` CLI, with the same results. `gtb version` refuses a
`.changeset/config.json` that sets `commit`, since committing is left to
changesets/action.

---
'@gtbuchanan/github-workflows': minor
---

Add a `disable-tools` input to mise-setup

It takes a comma-separated list of mise tools to skip and exports it as
`MISE_DISABLE_TOOLS` for the rest of the job, shims included. Each disabled set
caches separately, so a job skipping tools neither shrinks the cache other jobs
restore nor restores tools it skips. A `MISE_DISABLE_TOOLS` already in the job's
environment applies when the input is empty, and the two disagreeing fails the
step.

`ci.yml`'s jobs pass `npm:renovate`, which hk-config has you pin for a step
only `pre-commit.yml` runs, so they no longer install or cache it.

Every cache key changes, so each job's first run after the upgrade starts from
an empty cache.

---
'@gtbuchanan/github-workflows': minor
---

Run CI for a repository with no Node project or coverage

`ci.yml` takes a `coverage` input, default `true`. Set it `false` in a
repository whose tasks measure no coverage, and the Build legs upload none
and Codecov Upload skips. A repository with no `pnpm-lock.yaml` gets no pnpm
install: `gtb verify`, Build (android) and the Codecov upload run the gtb it
pins in mise, and a task with no gtb mise aggregate members, such as E2E Test's
in a repository with no e2e suite, is skipped.

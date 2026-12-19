---
'@gtbuchanan/github-workflows': minor
---

Run the repository's own mise tasks in CI

`ci.yml`'s Build, Slow Tests and E2E Test run gtb's mise aggregate in place of
turbo where the repository names its own mise tasks into the aggregate's
categories, such as a `test:shunit2:fast`. A repository without any keeps
running turbo directly.

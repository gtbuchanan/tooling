---
'@gtbuchanan/github-workflows': patch
---

Stop persisting the job token in checkouts that never fetch

Every reusable workflow's checkout now sets `persist-credentials: false`, so
later steps can't read the job token from the Git config, except `Pre-Commit
Run` and CD's `Publish`, whose `gtb` commands fetch from origin and keep it.

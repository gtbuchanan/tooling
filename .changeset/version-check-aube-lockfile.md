---
'@gtbuchanan/github-workflows': patch
---

Skip mise's npm tool lockfiles in `Version Check`

A change to an `aube-lock.yaml` under `.config/mise/locks/`, such as a lock file
maintenance refresh of an `npm:` tool, no longer counts each package it lists as
one the pull request declares.

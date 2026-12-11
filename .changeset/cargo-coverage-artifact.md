---
'@gtbuchanan/github-workflows': patch
---

Upload a Cargo workspace's lcov coverage to Codecov

The `coverage` artifact now carries `dist/coverage/cargo/`, where
`@gtbuchanan/cli` writes a Cargo workspace's coverage, from both the Build
and the Coverage Merge job.

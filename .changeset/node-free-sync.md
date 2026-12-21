---
'@gtbuchanan/cli': patch
---

Fix gtb sync and verify in a repository with no package.json

A repository that runs gtb from mise, with no Node project of its own, failed
both commands reading the root manifest. They now generate and check its mise
fragment, `test:bats:fast` and the aggregates included.

---
'@gtbuchanan/eslint-config': minor
---

Allow comments in Renovate config files

`renovate.json`, `.renovaterc.json` and a root `default.json` preset now lint as
JSONC, the format Renovate parses them in, so they can carry comments.

---
'@gtbuchanan/hk-config': minor
---

Replace jactionlint with arbitre, its v3 successor

`Workflows.jactionlint` and `jactionlintWith` are now `arbitre` and
`arbitreWith`, and `recommended` names the step `arbitre`. Replace the mise
tool with `"github:jdx/arbitre" = "3"` and rename `.github/jactionlint.yaml` to
`.github/arbitre.yaml`.

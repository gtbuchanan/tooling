---
'@gtbuchanan/hk-config': minor
---

Lint workflows at arbitre's `pedantic` profile by default

Workflows that passed at `correctness` can now fail the hook, and `hk fix`
applies the new rules' autofixes. Fix the findings, exempt a deliberate design
in `.github/arbitre.yaml`, or keep the old profile with
`arbitreWith("correctness")`.

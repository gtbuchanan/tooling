---
'@gtbuchanan/github-workflows': minor
---

Let a repository add to the shared dependency-review policy

`dependency-review.yml` now appends each list in a repository's
`.github/dependency-review-overlay.yml` to the shared policy, so it can exempt
a package only it depends on without forking the whole policy. The overlay may
hold only lists. An explicit `config-file` still replaces the shared policy.

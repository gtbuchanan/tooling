---
'@gtbuchanan/github-workflows': minor
---

Ask Renovate whether a pull request's dependencies are stale

Version Check fails on a dependency the pull request adds or changes that the
repository's mise-pinned `npm:renovate` would update right away. The
`minimum-release-age-days` input is removed in favor of `minimumReleaseAge`.

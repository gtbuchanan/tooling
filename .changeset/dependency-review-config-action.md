---
'@gtbuchanan/github-workflows': minor
---

Add a `dependency-review-config` composite action

It merges a repository's `.github/dependency-review-overlay.yml` onto the
shared dependency-review policy, appending each list it sets. A repository can
then exempt a package only it depends on without forking the whole policy, once
`dependency-review.yml` adopts the action in a follow-up.

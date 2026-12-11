---
'@gtbuchanan/github-workflows': major
---

Run `ci.yml`'s build on a matrix of operating systems

A new `os` input takes a JSON list of runner labels, defaulting to
`["ubuntu-26.04"]`, and Build, Slow Tests and Coverage Merge run once per
label.

Breaking: require the new `Conclusion` job in place of your `ci.yml` checks.
The matrix jobs now report with their runner label, as `Build (ubuntu-26.04)`,
so a required `Build` no longer matches.

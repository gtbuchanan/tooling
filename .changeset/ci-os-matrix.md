---
'@gtbuchanan/github-workflows': major
---

Run `ci.yml`'s build on a matrix of operating systems

A new `os` input takes a JSON list of runner labels, defaulting to
`["ubuntu-26.04"]`. Build, Slow Tests and Coverage Merge run once per label,
and each leg uploads its own coverage. Codecov Upload stays one job, uploading
every leg's coverage for Codecov to merge. The shared Renovate preset keeps the
labels in a caller's `os` current.

Breaking: a new `Conclusion` job is the one check to require from `ci.yml`. It
fails unless every other job passed or was skipped. The matrix jobs now report
with their runner label, as `Build (ubuntu-26.04)` and so on, which changes
with each image bump, so a required check on `Build`, `Slow Tests` or
`Coverage Merge` no longer matches. Replace your `ci.yml` required checks
(`Build`, `Codecov Upload`, `Config Check`, `E2E Test` and the rest) with
`Conclusion` in your branch protection or rulesets; jobs added later and image
bumps then leave the ruleset alone.

The `coverage` and `test-results-slow` artifacts are now named per OS,
`coverage-<os>` and `test-results-slow-<os>`, and the `download-artifact`
action gains a `pattern` input. `turbo-run` keeps each OS's turbo cache
entries apart, so the first run on each runner after upgrading misses turbo's
cache.

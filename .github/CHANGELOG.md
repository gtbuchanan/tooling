# @gtbuchanan/github-workflows

## 3.4.0

### Minor Changes

- d1d4649: Let a repository add to the shared dependency-review policy

  `dependency-review.yml` now appends each list in a repository's
  `.github/dependency-review-overlay.yml` to the shared policy, so it can exempt
  a package only it depends on without forking the whole policy. The overlay may
  hold only lists. An explicit `config-file` still replaces the shared policy.
- 161d8d1: Remove `turbo-run`'s cache check

  `turbo-run` no longer dry-runs turbo through `pnpm dlx` to skip `pnpm install`
  on a full cache hit. The check cost more than the install it skipped, and on
  Windows its `pnpm dlx` left an entry in the cached pnpm store that failed
  `pnpm store prune` on the next restore. turbo now runs from `node_modules`.

  Breaking: `turbo-run`'s `cache-hit` output and the `pnpm-resolve-pinned` action
  are removed. Drop any step reading either.
- 1e3c7ef: Ask Renovate whether a pull request's dependencies are stale

  Version Check fails on a dependency the pull request adds or changes that the
  repository's mise-pinned `npm:renovate` would update right away. The
  `minimum-release-age-days` input is removed in favor of `minimumReleaseAge`.

### Patch Changes

- 0110a68: Allow `uri-js` and `parse-statements` in the shared license policy

  GitHub assesses both under licenses their npm packages don't declare, so a
  repository adopting `@gtbuchanan/eslint-config` failed Dependency Review on
  them.

## 3.3.1

### Patch Changes

- 1b2c75b: Allow `Apache-2.0 WITH LLVM-exception` in the shared license policy

  `ar_archive_writer` declares it, and `insta` reaches it through `pest` 2.9, so a
  Rust repository testing with `insta` failed Dependency Review. The exception
  only adds permissions to Apache-2.0.
- bb1e0c3: Pass `ci.yml`'s Android leg when it writes no coverage

  `Build (android)` failed in a repository whose only tests are Cargo's, since
  Termux runs them without coverage and the upload required a report. It now
  uploads whatever the run wrote, and the host legs still fail on a missing one.

## 3.3.0

### Minor Changes

- b7e0230: Attach every CI leg's binary archives to the crates' releases

  CD's Publish job downloads each `binaries-*` artifact from the run into
  `dist/packages/binaries/`, so `gtb publish` releases a binary for every target
  CI built.
- 60fb28e: Upload each Build leg's binary archives as `binaries-<os>`

  Every Build leg uploads what `pack:binaries` archived for its host target, and
  Build (android) uploads `binaries-android`. A repository with no crate shipping
  binary archives uploads nothing.

### Patch Changes

- eb8d98e: Update the mise that `mise-setup` installs to 2026.12.20
- 1b15c17: Update `mise-setup`'s jdx/mise-action to v5.7.1

## 3.2.0

### Minor Changes

- 45a50d0: Pass a crates.io token to CD's publish step

  `cd.yml` takes an optional `CARGO_REGISTRY_TOKEN` secret and hands it to
  `gtb publish`, for publishing crates off github.com, where crates.io's trusted
  publishing is unavailable. On github.com `gtb publish` gets its token through
  trusted publishing, which each crate configures on crates.io.
- 5a2f865: Package and verify a Cargo workspace's crates under `pack`

  `pack` now runs `pack:cargo`, which runs `cargo package` over every member
  crate bound for crates.io, so a crate whose archive doesn't build fails CI
  instead of its publish. Crates with `publish = false`, or a `publish` list that
  leaves out crates.io, are left out. Needs Cargo 1.90 or later.

  Each crate's archive lands in `dist/packages/cargo/`, which `ci.yml` uploads in
  its `packages` artifact beside the npm tarballs.

### Patch Changes

- 71605a0: Stop persisting the job token in checkouts that never fetch

  Every reusable workflow's checkout now sets `persist-credentials: false`, so
  later steps can't read the job token from the Git config, except `Pre-Commit
  Run` and CD's `Publish`, whose `gtb` commands fetch from origin and keep it.
- 91d1079: Mint the CD App token with `actions/create-github-app-token` v3.5.0
- 5eaf589: Allow the PSF-2.0 license in `Dependency Review`

  It is the Python Software Foundation part of CPython's license, already allowed
  as Python-2.0, and it is what argparse 3 declares.
- f9f9671: Allow the Unicode-3.0 license in `Dependency Review`

  It is the permissive license of the Unicode data files, which `unicode-ident`
  declares beside MIT OR Apache-2.0, so a Cargo lockfile holding nearly any
  proc-macro crate no longer fails the license gate.
- 3218912: Install mise 2026.12.18 in `mise-setup`

  It drops the `rsa` and `crypto-bigint` crates flagged by RUSTSEC-2023-0071 and
  RUSTSEC-2026-0387, updates gix for GHSA-q54r-jf2p-rfr2, and refuses the revoked
  Node.js release signing key.
- 5412f01: Skip mise's npm tool lockfiles in `Version Check`

  A change to an `aube-lock.yaml` under `.config/mise/locks/`, such as a lock file
  maintenance refresh of an `npm:` tool, no longer counts each package it lists as
  one the pull request declares.

## 3.1.0

### Minor Changes

- a875c04: Cache Cargo dependency builds in CI

  On a turbo miss, `turbo-run` restores a root Cargo workspace's dependency
  builds through `Swatinem/rust-cache`. Forgejo needs runner v13.2.2 or later.

  After upgrading, Rust tasks miss turbo's cache once, since `turbo-run` now
  sets `CARGO_INCREMENTAL=0`, and `mise-setup` misses its cache once.
- 2bf91eb: Run CI for a repository with no Node project or coverage

  `ci.yml` takes a `coverage` input, default `true`. Set it `false` in a
  repository whose tasks measure no coverage, and the Build legs upload none
  and Codecov Upload skips. A repository with no `pnpm-lock.yaml` gets no pnpm
  install: `gtb verify`, Build (android) and the Codecov upload run the gtb it
  pins in mise, and a task with no gtb mise aggregate members, such as E2E Test's
  in a repository with no e2e suite, is skipped.

## 3.0.0

### Major Changes

- 423262b: Run `ci.yml`'s build on a matrix of operating systems

  A new `os` input takes a JSON list of runner labels, defaulting to
  `["ubuntu-26.04"]`, and Build, Slow Tests and Coverage Merge run once per
  label.

  Breaking: require the new `Conclusion` job in place of your `ci.yml` checks.
  The matrix jobs now report with their runner label, as `Build (ubuntu-26.04)`,
  so a required `Build` no longer matches.

### Minor Changes

- e615b85: Run the repository's own mise tasks in CI

  `ci.yml`'s Build, Slow Tests and E2E Test run gtb's mise aggregate in place of
  turbo where the repository names its own mise tasks into the aggregate's
  categories, such as a `test:shunit2:fast`. A repository without any keeps
  running turbo directly.
- 3e158fa: Add a `disable-tools` input to mise-setup

  It takes a comma-separated list of mise tools to skip and exports it as
  `MISE_DISABLE_TOOLS` for the rest of the job, shims included. Each disabled set
  caches separately, so a job skipping tools neither shrinks the cache other jobs
  restore nor restores tools it skips. A `MISE_DISABLE_TOOLS` already in the job's
  environment applies when the input is empty, and the two disagreeing fails the
  step.

  `ci.yml`'s jobs pass `npm:renovate`, which hk-config has you pin for a step
  only `pre-commit.yml` runs, so they no longer install or cache it.

  Every cache key changes, so each job's first run after the upgrade starts from
  an empty cache.
- 7774e35: Add an opt-in Android build to the CI workflow

  `ci.yml`'s `termux` input adds `Build (android)`, which runs `build:ci` through
  `gtb termux run`. It needs a `@gtbuchanan/cli` that has the command.

### Patch Changes

- 63b5a6d: Cache Rust and .NET installs in mise-setup

  mise installs Rust through rustup into `~/.rustup` and `~/.cargo`, and every
  .NET SDK into a shared root, all outside the cached mise data directory, so a
  job pinning either downloaded it again on every run. `mise-setup` now points
  mise's `rust.rustup_home`, `rust.cargo_home` and `dotnet.dotnet_root` into the
  cached directory. A `RUSTUP_HOME` or `CARGO_HOME` set in the repository's mise
  `[env]` still takes precedence.
- d19dd46: Upload a Cargo workspace's lcov coverage to Codecov

  The `coverage` artifact now carries `dist/coverage/cargo/`, where
  `@gtbuchanan/cli` writes a Cargo workspace's coverage, from both the Build
  and the Coverage Merge job.
- 068577e: Run changesets/action v2.2.0 in cd.yml
- 7d4cf54: Install mise 2026.12.11 through mise-action v5.6.2 in mise-setup

  The release stops mise from sending an exported github.com OAuth token to other
  GitHub hosts, and extends `extract_max_ratio` to vfox plugins, conda packages
  and `mise oci` layers. A mise `[env]` can no longer read the action's GitHub
  token while the action exports it.

## 2.0.0

### Major Changes

- c59f92a: Upload coverage to Codecov with GitHub OIDC instead of CODECOV_TOKEN

  `ci.yml`'s `Codecov Upload` job now requests `id-token: write`, so the job
  calling `ci.yml` must grant it alongside `contents: read`, or GitHub rejects the
  run before it starts. On github.com the upload then authenticates with an OIDC
  token, and the `CODECOV_TOKEN` secret can be deleted once the caller stops
  passing it.

  A `CODECOV_TOKEN` the caller still passes takes precedence. Codecov trusts only
  GitHub's OIDC issuer, so callers on Forgejo keep passing the secret; Forgejo
  ignores the permission grant.

### Minor Changes

- c392ae2: Run the reusable jobs on `ubuntu-26.04`

  On Forgejo, a job waits for a runner that registers this label, so register it
  before updating. The first run on the new image restores no `mise-setup` cache,
  since that cache is keyed on the OS release.

### Patch Changes

- c1dd9d3: Run `actions/create-github-app-token` v3.4.0 in `cd.yml`
- aad3896: Run `actions/dependency-review-action` v5.0.1 in `dependency-review.yml`

  A failure fetching the dependency comparison now reports more detail.
- 99b9c29: Key the `mise-setup` cache on `.config/mise.lock` as well as `mise.lock`
- df67e0b: Install mise v2026.12.1 in `mise-setup`

  `mise-setup` sets `MISE_LOCKED=1`, and from v2026.11.8 a locked install also
  rejects a `vfox:` tool download whose checksum differs from its `mise.lock`
  entry.

  mise v2026.11.15 removed the `ubi:` backend, so a `[tools]` entry that still
  names `ubi:` now fails to install in CI. Switch it to `github:` and run
  `mise lock`. The same release writes new lockfiles at format revision 5, which
  `mise-setup` can now read.

  Tool downloads no longer fail when GitHub's release CDN answers with its
  nonstandard `618 jwt:expired` status, which mise used to save as the download.
- 707ff58: Run `jdx/mise-action` v5.5.0 in `mise-setup`

  Installing mise no longer fails on a Windows runner whose `MISE_DATA_DIR` sits
  on another drive than the temp directory, or whose `PATH` finds an MSYS
  `curl.exe` first, and a failed mise download now logs its HTTP status and
  retries for longer.

  The action now runs the mise binary it verified against its checksum, where
  before a mise shim earlier on `PATH` could run in its place.
- 770a9cb: Run `rharkor/caching-for-turbo` v2.5.4 in `turbo-run`

  The action's bundled `undici`, `fast-uri`, `follow-redirects`, `joi`,
  `fast-xml-parser` and `find-my-way` are updated past their published
  advisories.

## 1.1.0

### Minor Changes

- 61affda: Run the reusable jobs on `ubuntu-24.04` instead of `ubuntu-latest`

  On Forgejo, a job waits for a runner that registers this label, so register it
  before updating.

### Patch Changes

- 24a1049: Document that `cd.yml` callers must pass `APP_PRIVATE_KEY` by name

  The value comes from the `release` environment, but only for a secret name the
  caller passed, so a call that passes no secrets leaves the App token step
  without a key.
- f9f3528: Fail the `Codecov Upload` job when the upload fails

  It used to pass regardless, which hid failures from a repository that doesn't
  require Codecov's statuses.
- 81cce42: Reference `actions/dependency-review-action` by its `v5.0.0` tag

  Its `v5` ref is a branch, which Renovate can't pin to a version.
- 9edb861: Grant `pull-requests: write` only to the `Dependency Review` job

  That job posts the PR comment, and `dependency-review.yml`'s workflow level now
  grants nothing. Existing callers keep working. The documented `pr.yml` now gives
  that scope to the `Dependencies` job alone, so a consumer can narrow their copy
  the same way.
- 5b01bef: Drop `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24` from the reusable workflows

  Node.js 24 has been the default JavaScript action runtime since GitHub removed
  Node.js 20, so the variable no longer does anything.
- 208d25e: Set `shell: bash` on every `run:` step of the reusable workflows

  jactionlint's `pedantic` profile requires it. Those steps now also run with
  `pipefail` and without the shell's profile and rc files.
- f381c2a: Run `ci.yml`'s artifact steps on Forgejo and Gitea

  The upstream `upload-artifact` and `download-artifact` refuse any server other
  than github.com. The steps now go through new `upload-artifact` and
  `download-artifact` composite actions. These run the upstream actions on
  github.com and, everywhere else, ChristopherHX's v4 forks, which drop that
  check.
- dcd38f0: Stop expanding inputs into `run:` script text

  `inputs.gtb-from-source` and `pnpm-resolve-pinned`'s `package` input now reach
  their scripts through environment variables. A `package` value holding shell
  syntax could previously run as a command in the caller's job.
- 46628e8: Key the `mise-setup` cache by OS release as well as architecture

  A runner image change no longer restores tools installed on the previous image.
  The first run after updating installs every tool again.
- 3d999b8: Pass the job token to mise only on github.com

  On Forgejo and Gitea, `github.token` is the forge's own token, which GitHub
  rejects, so `mise-setup` no longer sends it there. The `MISE_GITHUB_TOKEN`
  preset that worked around jdx/mise-action#292 is gone, since mise-action v5
  authenticates its own GitHub API calls.
- 0b04f55: Install mise v2026.11.0 in `mise-setup`

  `mise-setup` sets `MISE_LOCKED=1`, and from this release locked installs fail
  before downloading when a `mise.lock` entry for the runner's platform has a URL
  but no checksum. If your lockfile was written by hand or by an older mise, run
  `mise lock` once to fill in the checksums.
- 9e9e9e7: Run `jdx/mise-action` v5.2.6 in `mise-setup`
- 0fcc3e3: Pin the third-party actions to commits

  This covers the reusable workflows and composite actions, each pin carrying the
  full version in a comment.
- 3da86f6: Set `timeout-minutes` on every reusable job

  A hung job is now cancelled instead of holding a runner for GitHub's 6-hour
  default: 30 minutes for Build, E2E Test and Slow Tests, and 10–15 for the rest.
- 1d83cfb: Add a `version-check` composite action

  It holds `dependency-review.yml`'s Version Check script as a shell file. The
  Version Check job now runs through it, with no change in what it checks.
- 7adf714: Wrap every `if:` condition in `${{ }}`

  This covers the reusable workflows and composite actions, as jactionlint's
  `pedantic` profile requires. Each condition evaluates as before.

## 1.0.0

### Major Changes

- d60fe3e: Release the reusable workflows and composite actions as `v<version>`

  A caller pinned to a release, such as `ci.yml@v1.0.0`, gets every action and
  nested workflow from that same release.

  `cd.yml` publishes with the GitHub App token, narrowed per job to what that
  job writes. Both tokens ask for Workflows write, so the App needs it in every
  calling repository, and a caller grants CD `contents: read` rather than
  `contents: write`.

  Both jobs run in the `release` environment, so `APP_PRIVATE_KEY` can be an
  environment secret limited to the default branch, out of reach of pull
  request runs; a repository secret still works. Protection rules on `release`
  now gate the version job too.

# @gtbuchanan/hk-config

## 0.10.0

### Minor Changes

- 4741e2f: Add `cargo-fmt` to `recommended`

  `Rust.cargoFmt` runs hk's `cargo_fmt` builtin over each changed Rust file's
  crate. It needs cargo and rustfmt on PATH wherever Rust files change, and a
  repository whose own `hk.pkl` already defines a `cargo-fmt` step can drop it.

## 0.9.0

### Minor Changes

- 0749164: Lint workflows at arbitre's `pedantic` profile by default

  Workflows that passed at `correctness` can now fail the hook, and `hk fix`
  applies the new rules' autofixes. Fix the findings, exempt a deliberate design
  in `.github/arbitre.yaml`, or keep the old profile with
  `arbitreWith("correctness")`.
- 093b610: Replace jactionlint with arbitre, its v3 successor

  `Workflows.jactionlint` and `jactionlintWith` are now `arbitre` and
  `arbitreWith`, and `recommended` names the step `arbitre`. Replace the mise
  tool with `"github:jdx/arbitre" = "3"` and rename `.github/jactionlint.yaml` to
  `.github/arbitre.yaml`.
- 2c89b6f: Bump the hk package imports to v2.18.0

  Move your own `hk.pkl` `amends` URL to v2.18.0 in the same change.

## 0.8.0

### Minor Changes

- d787a1d: Validate Codecov config at push time

  `hooksFor` now also builds a `pre-push` hook, running the new
  `Defaults.pushSteps`: steps that call the network, kept off the commit path.
  The first is `codecov-config`, which checks the Codecov config against
  Codecov's validator, catching the misspelled key Codecov would otherwise
  silently ignore. `check` runs it too, so CI does. It needs `curl` 7.76 or later
  on PATH, and an existing clone gets the `pre-push` hook once `hk install` runs
  again, as `mise install` does.
- 7b4be0f: Add the ESLint step as `Defaults.nodeSteps(prefix)`

  Spread `...Defaults.nodeSteps("pnpm exec")` in place of a hand-written `eslint`
  step. It runs `eslint --max-warnings=0 --no-warn-ignored` over every changed
  file, as the step consumers have been copying does, and `Eslint.eslintArgs`
  keeps those flags for a repository that replaces the command. Requires ESLint 10.
- d094b74: Bump the hk package imports to v2.15.0

  `HkPackage.pkl` imports hk's `Config.pkl` and `Builtins.pkl` from a
  version-pinned release URL, now v2.15.0.

  Move your own `hk.pkl` `amends` URL to v2.15.0 in the same change. Pkl treats
  the same class from two hk versions as unrelated types, so a config amending
  one version while importing a preset built on another fails to evaluate.

  hk v2.15.0 publishes no binary for Intel macOS, so mise cannot install it
  there.
- 7b360ac: Move each preset step into a module of its own

  Breaking: `Defaults.pkl` now holds only `recommended`, `gtbCliSteps` and
  `hooksFor`. Every step and exclude pattern moved to a module named for its tool,
  so a reference to one through `Defaults` no longer resolves. Import the module
  from the same package URL and reference the member through it:

  - `defaultExclude`, `lockfileExclude`, `vendorExclude` → `Exclude.pkl`
  - `fileHygiene`, `forbidSubmodules` → `Hygiene.pkl`
  - `jactionlint`, `jactionlintWith`, `JactionlintProfile` → `Workflows.pkl`
  - `renovateConfig` → `Renovate.pkl`
  - `shellcheck`, `shfmt`, `shell` → `Shell.pkl`

  A repository that uses only `recommended`, `gtbCliSteps` and `hooksFor` needs no
  change.
- 30ccd82: Reject paths Windows can't check out, in `recommended`

  The new `illegal-windows-names` step fails a commit that adds a reserved device
  name (`aux`, `com1`, ...), a character Windows forbids in a path, or a path
  segment ending in a space or a dot. It's a no-op on Windows, which can't create
  such names; it guards commits made on Linux and macOS, CI included.

### Patch Changes

- d7a613c: Lint bats test files with the `shellcheck` and `shfmt` steps

  The steps selected shell sources by hk's `shell` content type alone, which
  doesn't recognize a `#!/usr/bin/env bats` shebang, so `*.bats` files went
  unlinted. Both steps now select them too.
- 72acd9d: Run `gtb-verify` on a change to any mise config gtb reads

  The step fired only on a root `mise.toml`, so editing `.mise.toml`,
  `.config/mise.toml` or `.config/mise/config.toml` skipped the drift check. It
  now stages `.config/mise/conf.d/gtb.toml`, where `@gtbuchanan/cli` writes the
  hk mise tasks, in place of `mise.tasks.toml`, so upgrade the two together.

## 0.7.0

### Minor Changes

- 030b02f: Bump the hk package imports to v2.11.0

  `Defaults.pkl` imports hk's `Config.pkl` and `Builtins.pkl` from a
  version-pinned release URL, now v2.11.0 to match `mise.toml`.

  Move your own `hk.pkl` `amends` URL to v2.11.0 in the same change. Pkl treats
  the same class from two hk versions as unrelated types, so a config amending
  one version while importing a preset built on another fails to evaluate.
- e8cd571: Add `gtbCliSteps(prefix)`, a step that runs `gtb verify`

  The `gtb-verify` step it returns runs `gtb verify` and fixes drift with
  `gtb sync`, re-staging what sync writes. Spread it into a step mapping with the
  prefix that resolves `gtb` in your repo: `null` when gtb comes from a mise
  `npm:@gtbuchanan/cli` tool, `"pnpm exec"` when it's a workspace devDependency.

  A repo that adopts only the hk preset needs `@gtbuchanan/cli` 2.0.1 or later,
  and can then replace a hand-written `gtb verify mise` step with this one.
- fd8436f: Add `jactionlintWith(profile)` to build jactionlint at any profile

  It takes `correctness`, `default` or `pedantic`. `jactionlint` stays the
  `correctness` instance, so `recommended` is unchanged.

## 0.6.0

### Minor Changes

- cd04e8a: Bump the hk package imports to v2.9.0

  `Defaults.pkl` imports hk's `Config.pkl` and `Builtins.pkl` from a
  version-pinned release URL, now v2.9.0 to match `mise.toml`.

  Move your own `hk.pkl` `amends` URL to v2.9.0 in the same change. Pkl treats
  the same class from two hk versions as unrelated types, so a config amending
  one version while importing a preset built on another fails to evaluate.
- 33ebdfb: Replace the actionlint step with jactionlint

  rhysd/actionlint has stopped releasing, and its hardcoded runner labels turn
  every new GitHub runner into a `runner-label` error. The step now wraps hk's
  `Builtins.jactionlint` (jdx/jactionlint, the maintained fork), which also
  lints composite actions and Dependabot config. It runs the `correctness`
  profile, the checks actionlint made, and `--profile` overrides a repo's
  `.github/jactionlint.yaml`, so amend the step's argv to run another.

  Breaking:

  - The step key in `recommended` and the export are renamed from `actionlint`
    to `jactionlint`. Rename any amendment and any `-S actionlint` or
    `--skip-step actionlint`.
  - Swap the mise `actionlint` pin for `jactionlint` (`github:jdx/jactionlint`).
  - Shellcheck now runs on Windows too, so run-script findings that only Linux
    reported appear there as well.

## 0.5.0

### Minor Changes

- ea1ea31: Bump the hk package imports to v2.5.0

  `Defaults.pkl` imports `Config.pkl` and `Builtins.pkl` from a
  version-pinned hk release URL, so consumers of the preset resolve
  whichever hk the pin names. Move that pin to v2.5.0, matching the
  version `mise.toml` installs.

  A consumer moves its own `hk.pkl` `amends` URL to v2.5.0 in the same
  change that takes this release. The preset's steps carry `tests` typed
  by the hk package it imports, and Pkl treats the same class from two
  hk versions as unrelated types, so a config that amends one version
  while importing a preset built on another fails to evaluate with
  `property 'expect' expected StepTestExpect, got Object`.

### Patch Changes

- 1e980b0: Annotate the mapping `hooksFor` builds, so amending a hook keeps the preset's steps

  The evaluator hk embeds merges into an existing Mapping entry only where it
  recorded the Mapping's value type, which a bare `new { ... }` does not. A
  consumer amending one hook therefore rebuilt that hook from the amendment
  alone and silently lost every preset step — `check` running one step and
  exiting 0. Consumers carrying the re-spread workaround
  (`steps { ...allSteps ["extra"] = extraStep }`) can drop it.

## 0.4.0

### Minor Changes

- 14bda59: Bump the hk package imports to v2.0.0

  `Defaults.pkl` imports `Config.pkl` and `Builtins.pkl` from a
  version-pinned hk release URL, so consumers of the preset resolve
  whichever hk the pin names. Move that pin to v2.0.0, matching the
  version `mise.toml` installs.

  Every step in the preset evaluates against the v2 schema unchanged, so
  taking this release is a bump rather than a port. A consumer still has
  to move its own `hk.pkl` `amends` URL and its mise pin together, since
  the preset no longer evaluates under hk 1.x.

  hk 2.0 stages fixed files in `pre-commit` alone. The hook trio
  `hooksFor` builds keeps the behavior it had there, and `hk fix` now
  leaves the index untouched unless given `--stage`.

  hk 2.0 also drops every configuration input other than Pkl, `hk.toml`,
  `.hkrc.pkl`, `UserConfig.pkl`, `hk generate` and `Config.Regex` among
  them. A consumer using one of those migrates before it can take this
  release; hk names the replacement for each input it rejects.

  A consumer below hk 1.58.1 gets a rewritten `hk` entry in `mise.lock`
  as well: mise installs 1.58.1 and later through the `packslip` backend
  rather than `aqua`, so each platform gains a `signer` field and loses
  `url_api`. Regenerate the entry with `mise lock hk` under mise 2026.9.5
  or newer.

## 0.3.0

### Minor Changes

- e8b2968: Bump the hk package imports to v1.55.0 and port the actionlint step

  `Defaults.pkl` imports `Config.pkl` and `Builtins.pkl` from a
  version-pinned hk release URL, so consumers of the preset resolve
  whichever hk the pin names. Move that pin to v1.55.0, matching the
  version `mise.toml` installs.

  hk 1.55.0 wraps builtin commands in a `CommandSpec` (a command paired
  with its declared `effect`), so `Builtins.actionlint.check` is no
  longer a bare `Command` and reading `.argv` off it fails evaluation.
  The Windows shellcheck-deadlock workaround now reaches through
  `CommandSpec.command` for the builtin's argv, and amends the builtin's
  spec rather than replacing it, so the declared `effect` keeps tracking
  upstream.

  This is the preset's first release that requires hk 1.55.0 — the
  actionlint step is written against the new schema and will not evaluate
  against an earlier hk.

## 0.2.4

### Patch Changes

- 1574fba: Bump the hk package imports to v1.54.1

  `Defaults.pkl` imports `Config.pkl` and `Builtins.pkl` from a
  version-pinned hk release URL, so consumers of the preset resolve
  whichever hk the pin names. Move that pin to v1.54.1, matching the
  version `mise.toml` installs.

## 0.2.3

### Patch Changes

- 53b00a0: Bump the hk package imports to v1.54.0

  `Defaults.pkl` imports `Config.pkl` and `Builtins.pkl` from a
  version-pinned hk release URL, so consumers of the preset resolve
  whichever hk the pin names. Move that pin to v1.54.0, matching the
  version `mise.toml` installs.

## 0.2.2

### Patch Changes

- 88a62d6: Bump the bundled hk `Config`/`Builtins` import to 1.53.0

  The builtin schemas the preset builds on are unchanged, so no preset
  step needed reworking. The releases in this range fix hook behavior the
  preset depends on:

  - The `pre-commit` hook stashes via `patch-file`; hk no longer stashes
    at all when a hook has no steps to run.
  - The `no-commit-to-branch` guard now tolerates a detached HEAD instead
    of erroring.
  - A failed step no longer leaves its dependents blocked.

## 0.2.1

### Patch Changes

- 1029c5f: Bump the bundled hk `Config`/`Builtins` import to 1.51.0

  hk 1.51 reworked two builtin schemas the preset builds on:

  - Builtins now expose commands as structured argv (`Config.Command`)
    rather than shell strings. The actionlint step reads the builtin's
    command into a per-OS `Script` (string-only), so it joins the argv
    back into a string.
  - The `shellcheck`/`shfmt` builtins select files via `match_any`, whose
    `sh`/`bash` type clause over-matches non-shell files (markdown, JSON,
    YAML). The preset clears `match_any` and keeps selecting by the
    narrower `shell` content type, which hk 1.51 also requires (it rejects
    `match_any` combined with a top-level `types`).

## 0.2.0

### Minor Changes

- 02e25ff: Drop hk batching/diff workarounds fixed upstream in hk 1.47

  hk 1.47 made auto-batching respect the platform command-line limit
  (cmd.exe on Windows) and added a no-merge-base fallback for ref diffs,
  so the local workarounds are no longer needed:

  - `@gtbuchanan/hk-config`: drop the `batchFiles` primitive and the
    per-step `batch` wiring from `fileHygiene` — hk auto-batches under the
    arg limit on its own.
  - `@gtbuchanan/cli`: `gtb hk all` no longer sets `HK_BATCH`, and
    `gtb hk base` hands the range to hk as `--from-ref=<base> --to-ref=HEAD`
    instead of pre-computing the changed-file list.

- 1b63553: Expand the shared preset so consumers adopt it in ~one line instead of
  re-declaring every step and hook.

  - Add `actionlint` (carries the Windows shellcheck-deadlock workaround
    previously inline in the self-host `hk.pkl`), `shellcheck`, and `shfmt`
    steps. `shellcheck` / `shfmt` select shell sources by content type
    (extension and shebang, matching extensionless scripts) with
    `defaultExclude` pre-wired.
  - Add the `shell` group (`shellcheck` + `shfmt`) and the `recommended`
    step mapping (file hygiene + `forbid-submodules` + `renovate-config` +
    `actionlint` + shell) for one-line adoption; every step is glob/type-gated,
    so inapplicable steps are inert.
  - Add `hooksFor(steps)`, building the standard `pre-commit` / `check` /
    `fix` hook trio (pre-commit stashes via `patch-file` and adds the
    commit-time-only `no-commit-to-branch` guard).

## 0.1.0

### Minor Changes

- Initial release

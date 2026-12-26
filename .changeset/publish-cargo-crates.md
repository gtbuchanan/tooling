---
'@gtbuchanan/cli': minor
---

Version Cargo crates with changesets and publish them to crates.io

A changeset now releases a crate of a root virtual Cargo workspace by name:
`gtb version` bumps its `Cargo.toml`, the requirements on it and `Cargo.lock`,
and `gtb changeset check` requires a changeset for a change to it or to
anything it inherits from the root's `[workspace]` tables.
`gtb publish` publishes each crate whose version crates.io lacks, through
trusted publishing or `CARGO_REGISTRY_TOKEN`, and creates a `<crate>@<version>`
GitHub release. Needs Cargo 1.90 or later.

Set `publish = false` on every crate not meant for crates.io, and run `pack`
before `gtb publish`, as `cd.yml` does: it refuses to publish an archive that
differs from the one `pack` verified. `version.workspace = true` isn't
supported yet. `changedFilePatterns` in `.changeset/config.json` applies to
crates too, so add `!tests/**` beside a `!test/**` to keep a crate's
integration-test edits from needing a changeset. A `Cargo.lock` change isn't
counted, as a `pnpm-lock.yaml` one isn't.

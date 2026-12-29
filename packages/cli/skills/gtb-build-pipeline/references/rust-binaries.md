# Shipping a crate's binaries as archives

## Archiving binaries under `pack`

A crate ships its binaries as archives by declaring `[package.metadata.gtb.binaries]` in its own `Cargo.toml`, apart from `publish`:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"] # optional; defaults to every [[bin]]
include = ["my-tool.schema.json"]
```

`pack` then waits on `pack:binaries`, which runs `gtb task pack:binaries` on the workspace package. The leaf runs `cargo build --release --locked` with a `--package` for every crate declaring the table and a `--bin` for each binary it archives, reads the host target from `rustc -vV`, and writes `<crate>-<version>-<target>.zip` on a Windows target and `.tar.gz` on every other to `dist/packages/binaries/`. Each archive holds the binaries and then the `include` files at its root, so an installer finds a binary by its own name. `include` lists files checked into the crate, by their path relative to it: the leaf runs no command to generate one, so a crate keeps a generated file's checked-in copy in step with a test. Every entry is dated to 1980 and given a Unix mode, so a binary extracted from either format stays executable and the same files give the same bytes.

The leaf empties `dist/packages/binaries/` first, so a version bump leaves only the current version's archives, and the directory is the task's turbo output, so a cache hit restores it. A table naming a binary the crate doesn't build, on a crate with no binary target, with an `include` path outside the crate, or of a shape gtb can't read fails the task with every crate's reason. So does a binary whose required features are off, or one a configured `build.target` builds elsewhere. It hashes Cargo's environment as `pack:cargo` does, and builds for the host alone, so the targets that ship are the ones CI has a runner for.

## Attaching binary archives to crate releases

A crate shipping binary archives gets the ones for its version in `dist/packages/binaries/` attached to its `<crate>@<version>` release by `gtb publish`, with a `SHA256SUMS` listing each archive's digest in `sha256sum --check` format. `cd.yml` downloads every CI leg's `binaries-*` artifact there first, so the release carries a binary for each target CI built. A crate with no archive there fails its own release rather than publishing one without them, and isn't published to crates.io either, while the other crates still are. A crate whose release already exists needs no archives, so a run without `pack` backfilling another release still passes. A crate that ships binary archives gets its release even where `publish = false`, or a `publish` list leaving out `crates-io`, keeps it off crates.io.

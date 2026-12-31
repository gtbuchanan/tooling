# Shipping a crate's binaries as archives

## Archiving binaries under `pack`

A crate ships its binaries as archives by declaring `[package.metadata.gtb.binaries]` in its own `Cargo.toml`, apart from `publish`:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"] # optional; defaults to every [[bin]]
include = ["my-tool.schema.json"]
```

`pack` then waits on `pack:binaries`, which runs `gtb task pack:binaries` on the workspace package. The leaf runs `cargo build --release --locked` with a `--package` for every crate declaring the table and a `--bin` for each binary it archives, reads the host target from `rustc -vV`, and writes `<crate>-<version>-<target>.zip` on a Windows target and `.tar.gz` on every other to `dist/packages/binaries/`. Each archive holds the binaries and then the `include` files at its root, so an installer finds a binary by its own name. `include` lists files checked into the crate, by their path relative to it. A file the crate's own binary prints comes from `generate`, below. Every entry is dated to 1980 and given a Unix mode, so a binary extracted from either format stays executable and the same files give the same bytes.

The leaf empties `dist/packages/binaries/` first, so a version bump leaves only the current version's archives, and the directory is the task's turbo output, so a cache hit restores it. A table naming a binary the crate doesn't build, on a crate with no binary target, with an `include` path outside the crate, or of a shape gtb can't read fails the task with every crate's reason. So does a binary whose required features are off, or one a configured `build.target` builds elsewhere. It hashes Cargo's environment as `pack:cargo` does, and builds for the host alone, so the targets that ship are the ones CI has a runner for.

## Generating archived files with the crate's binaries

A file a binary prints about itself, such as a manifest carrying the crate's version, goes in the archives through `generate` rather than as a checked-in copy that every version bump makes stale:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"]

[[package.metadata.gtb.binaries.generate]]
artifacts = ["my-tool.manifest.json"]
build = ["my-tool-manifest"]
```

`build`'s first element names one of the crate's own `[[bin]]` targets, and the rest are its arguments. The leaf adds it to the release build, then runs it in a scratch directory under the target directory that it empties first. Each leg builds for its own host, so it can always run it. `bins` defaults to every `[[bin]]`, so a helper such as `my-tool-manifest` stays out of what an archive install gets only once `bins` lists the binaries to ship, while `cargo install` still installs it, which is what a user without the archive needs to write the file themselves. A name that is no `[[bin]]` target fails the task, as does one cargo didn't build. With one artifact the command didn't write itself, the leaf writes the command's stdout to it, since redirecting would need a shell Windows lacks. Otherwise the command writes them into the directory it runs in, as one taking an output path does. Each lands in every archive beside the binaries. An artifact is a plain file name, and one named as a binary (its `.exe` name included), an `include` file or another artifact, in any case, fails the task, as do a nonzero exit and an artifact the command didn't write. turbo caches the archives on the crate's sources, so the command's output has to depend on nothing else, a clock included.

## Attaching binary archives to crate releases

A crate shipping binary archives gets the ones for its version in `dist/packages/binaries/` attached to its `<crate>@<version>` release by `gtb publish`, with a `SHA256SUMS` listing each archive's digest in `sha256sum --check` format. `cd.yml` downloads every CI leg's `binaries-*` artifact there first, so the release carries a binary for each target CI built. A crate with no archive there fails its own release rather than publishing one without them, and isn't published to crates.io either, while the other crates still are. A crate whose release already exists needs no archives, so a run without `pack` backfilling another release still passes. A crate that ships binary archives gets its release even where `publish = false`, or a `publish` list leaving out `crates-io`, keeps it off crates.io.

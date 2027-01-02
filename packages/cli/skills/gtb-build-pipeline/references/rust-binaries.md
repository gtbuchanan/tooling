# Shipping a crate's binaries as archives

## Archiving binaries under `pack`

A crate ships its binaries as archives by declaring `[package.metadata.gtb.binaries]` in its own `Cargo.toml`, apart from `publish`:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"] # optional; defaults to every [[bin]]
include = ["my-tool.schema.json"]
targets = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]
```

`targets` lists the rustc target triples to archive for, and the table takes no default, so the archives a repository ships don't depend on the machine that ran `pack`. Each target becomes a `pack:cargo:<target>` task on the workspace package, and `pack` waits on every one. The task runs `gtb task pack:cargo:binaries --target=<target>`, which builds with a `--package` for every crate declaring that target and a `--bin` for each binary it archives, then writes `<crate>-<version>-<target>.zip` on a Windows target and `.tar.gz` on every other to `dist/packages/binaries/`. Each archive holds the binaries and then the `include` files at its root, so an installer finds a binary by its own name. `include` lists files checked into the crate, by their path relative to it. A file the crate's own binary prints comes from `generate`, below. Every entry is dated to 1980 and given a Unix mode, so a binary extracted from either format stays executable and the same files give the same bytes.

The leaf deletes its own target's archives from `dist/packages/binaries/` first, so a version bump leaves only the current version's, and those archives are the task's turbo output, so a cache hit restores them. A table naming a binary the crate doesn't build, on a crate with no binary target, with an `include` path outside the crate, with no `targets`, or of a shape gtb can't read fails the task with every crate's reason, and `gtb verify` reports it. So does a binary whose required features are off, or one a configured `build.target` builds elsewhere. It hashes Cargo's environment as `pack:cargo` does.

## Generating archived files with the crate's binaries

A file a binary prints about itself, such as a manifest carrying the crate's version, goes in the archives through `generate` rather than as a checked-in copy that every version bump makes stale:

```toml
[package.metadata.gtb.binaries]
bins = ["my-tool"]

[[package.metadata.gtb.binaries.generate]]
artifacts = ["my-tool.manifest.json"]
build = ["my-tool-manifest"]
```

`build`'s first element names one of the crate's own `[[bin]]` targets, and the rest are its arguments. The leaf adds it to the release build, then runs it in a scratch directory under the target directory that it empties first. `bins` defaults to every `[[bin]]`, so a helper such as `my-tool-manifest` stays out of what an archive install gets only once `bins` lists the binaries to ship, while `cargo install` still installs it, which is what a user without the archive needs to write the file themselves. A name that is no `[[bin]]` target fails the task, as does one cargo didn't build. With one artifact the command didn't write itself, the leaf writes the command's stdout to it, since redirecting would need a shell Windows lacks. Otherwise the command writes them into the directory it runs in, as one taking an output path does. Each lands in every archive beside the binaries. An artifact is a plain file name, and one named as a binary (its `.exe` name included), an `include` file or another artifact, in any case, fails the task, as do a nonzero exit and an artifact the command didn't write. turbo caches the archives on the crate's sources, so the command's output has to depend on nothing else, a clock included.

## Cross-compiling binary archives for other targets

The leaf builds every target it can with `cargo zigbuild --release --locked --target=<target>`, the host's own included. cargo-zigbuild links with zig, which carries the libraries a macOS binary links by default, so a crate that links no other framework builds for macOS from Linux without an SDK. zig also carries musl, and Rust links a musl target statically, so an `aarch64-unknown-linux-musl` archive runs on arm64 Linux, Termux included. There, a static binary resolves no hostnames, since musl reads nameservers only from `/etc/resolv.conf`, which Termux lacks, and one verifying certificates against the system store needs `SSL_CERT_FILE=$PREFIX/etc/tls/cert.pem`.

zig links neither MSVC nor Android, so `*-windows-msvc` and `*-linux-android` targets build with `cargo build --target=<target>`, and only on a host of that target. On any other host their task fails. Each target has the one build path, whichever machine runs it, so a shared turbo cache never serves an archive built a different way.

A generator runs on the machine building the archives, which a cross-built binary may not, so the leaf builds generators for the host without `--target`. Every target's archive packs the files they write, which assumes their output doesn't vary by target.

The machine needs `cargo-zigbuild` and `zig` on PATH and rustup's standard library for each target. With mise, that is the `cargo-zigbuild` and `zig` tools and a `targets` option on `rust`:

```toml
[tools]
cargo-zigbuild = "0.25.1"
rust = { targets = "aarch64-apple-darwin,aarch64-unknown-linux-musl,x86_64-apple-darwin", version = "1.101.0" }
zig = "0.17.1"
```

## Attaching binary archives to crate releases

A crate shipping binary archives gets the ones for its version in `dist/packages/binaries/` attached to its `<crate>@<version>` release by `gtb publish`, with a `SHA256SUMS` listing each archive's digest in `sha256sum --check` format. `cd.yml` downloads every CI leg's `binaries-*` artifact there first, so the release carries a binary for each target CI built. A crate with no archive there fails its own release rather than publishing one without them, and isn't published to crates.io either, while the other crates still are. A crate whose release already exists needs no archives, so a run without `pack` backfilling another release still passes. A crate that ships binary archives gets its release even where `publish = false`, or a `publish` list leaving out `crates-io`, keeps it off crates.io.

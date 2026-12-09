---
'@gtbuchanan/github-workflows': patch
---

Cache Rust and .NET installs in mise-setup

mise installs Rust through rustup into `~/.rustup` and `~/.cargo`, and every
.NET SDK into a shared root, all outside the cached mise data directory, so a
job pinning either downloaded it again on every run. `mise-setup` now points
mise's `rust.rustup_home`, `rust.cargo_home` and `dotnet.dotnet_root` into the
cached directory. A `RUSTUP_HOME` or `CARGO_HOME` set in the repository's mise
`[env]` still takes precedence.

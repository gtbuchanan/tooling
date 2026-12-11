---
'@gtbuchanan/cli': minor
---

Add `gtb termux run` to run a command in a Termux userland

`gtb termux run -- <command>` runs the command in `termux/termux-docker`,
over a snapshot of the repository's tracked and unignored files streamed to
the container's stdin. The container installs git, jq, mise, Node.js and npm,
Rust for a Cargo workspace, anything named with `--package`, and the pnpm
version the repository pins, then sources the `--setup` script, if one is
given, before the command runs. `CI` and
any `TURBO_*` variables cross from the host, so a turbo remote cache works
inside. `--output <path>` copies what the command wrote back into the
checkout, such as coverage, and gtb exits with the command's own code. Docker
is required.

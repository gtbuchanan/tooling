---
'@gtbuchanan/cli': minor
---

Add `gtb termux run` to run a command in a Termux userland

`gtb termux run -- <command>` runs the command natively on a Termux device,
after checking that the tools it needs are installed, and anywhere else in
`termux/termux-docker`, which `--docker` also forces on a device. The
container gets a snapshot of the repository's tracked and unignored files on
its stdin, and installs git, jq, mise, Node.js and npm, Rust for a Cargo
workspace, anything named with `--package`, and the pnpm version the
repository pins. Either way, the `--setup` script, if one is given, is sourced
before the command runs. `CI` and any `TURBO_*` variables cross into the
container, so a turbo remote cache works inside, and `--output <path>` copies
what the command wrote back into the checkout, such as coverage. gtb exits
with the command's own code.

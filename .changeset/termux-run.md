---
'@gtbuchanan/cli': minor
---

Add `gtb termux run` to run a command in a Termux userland

`gtb termux run -- <command>` runs the command in `termux/termux-docker`,
over a snapshot of the repository's tracked and unignored files streamed to
the container's stdin. Docker is required.

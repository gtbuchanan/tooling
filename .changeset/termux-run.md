---
'@gtbuchanan/cli': minor
---

Add `gtb termux exec` and `gtb termux run`

They run a command or a turbo task in a Termux userland: natively on a Termux
device, and in `termux/termux-docker` anywhere else. `gtb termux run` runs gtb's
mise aggregate in place of turbo where the repository adds its own mise tasks to
it.

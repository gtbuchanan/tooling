---
'@gtbuchanan/cli': patch
---

Fail only test:bats:fast when an install is missing bats

gtb resolved bats and its libraries when its command registry loaded, so an
install missing one crashed every command, `gtb sync` and `gtb termux` among
them. They now resolve when `test:bats:fast` runs.

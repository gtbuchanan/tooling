---
'@gtbuchanan/cli': minor
---

Ship bats-support and bats-assert with test:bats:fast

A suite loads them with `bats_load_library bats-support` and
`bats_load_library bats-assert`, with no dependency or path of its own.
`test:bats:fast` puts gtb's copies on `BATS_LIB_PATH` ahead of the caller's
value, or ahead of bats' `/usr/lib/bats` default when the caller sets none.

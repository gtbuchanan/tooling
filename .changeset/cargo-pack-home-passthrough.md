---
'@gtbuchanan/cli': patch
---

Pass `CARGO_HOME` and `RUSTUP_HOME` through to `pack:cargo`

turbo's strict environment mode kept both from the task, so its cargo read the
crates from `~/.cargo` wherever CI moves the homes. Cargo then rebuilt every
dependency in place, and a parallel `cargo test` could fail its doctests with
E0460.

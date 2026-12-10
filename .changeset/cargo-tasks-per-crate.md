---
'@gtbuchanan/cli': patch
---

Run a Cargo workspace's lint, check and tests per crate in every run

An unfiltered turbo run took the workspace package's commands, which cover
every crate, so editing one crate reran clippy, `cargo check` and the tests
across the whole workspace, and a turbo cache shared across machines missed
for all of them. `gtb sync` now gives the workspace package's `lint`, `check`
and `test` a command that does nothing and has them depend on each crate's own
task, so every run takes each crate's command and the crates that didn't
change replay from cache. Run `gtb sync` to pick it up.

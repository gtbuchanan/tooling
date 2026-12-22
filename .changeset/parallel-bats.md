---
'@gtbuchanan/cli': minor
---

Run test:bats:fast's suite files concurrently

Each `test/**/*.bats` file runs in a bats process of its own, up to one per
core, so a repository with several suites no longer runs them one after
another. Each suite's start is logged, and its output prints whole as it
finishes; the task fails naming every suite that failed, after all of them
have run.

Set `BATS_NO_PARALLELIZE_ACROSS_FILES`, bats' own opt-out, to run the suites
one at a time, for suites that share state or a device short on memory.
Arguments passed to the task reach each suite's process, so an option naming
one output for the run, such as `--output` with a report formatter, is written
once per suite, and the output is a TAP stream per suite rather than one.

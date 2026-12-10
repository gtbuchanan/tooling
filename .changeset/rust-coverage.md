---
'@gtbuchanan/cli': minor
---

Collect and upload a Cargo workspace's test coverage

The workspace package's `test` now runs `gtb task test:cargo`, which runs the
workspace's tests under `cargo llvm-cov` and writes lcov to
`dist/coverage/cargo/lcov.info`. CI uploads it to Codecov under the
workspace's metadata `name`, and turbo caches it with the test results.
`coverage:merge` runs it too, restoring the report from cache.

Install cargo-llvm-cov and rustup's `llvm-tools-preview` component wherever
`check` runs, such as with mise's `cargo-llvm-cov` and `rust` with
`components = "llvm-tools-preview"`. Without them `check` fails with an
install hint. On Android, where Termux's `rust` can't run instrumented tests,
it runs plain `cargo test` instead. Run `gtb sync` to pick up the new `test`
override.

---
'@gtbuchanan/cli': minor
---

Run a single-package root's own tasks beside a Cargo workspace

turbo reads a single-package root as the monorepo root `//` once Cargo support
is on, so `gtb verify` refused a root with tasks of its own, such as ESLint over
a Rust repository's Markdown. Sync now also writes each task the root runs
under its `//#` key, and forbids a root script named as one of its aggregates.

---
'@gtbuchanan/cli': minor
---

Run bats suites under `test/` as `test:bats:fast`

A package holding a `*.bats` file anywhere under `test/` gets a
`test:bats:fast` leaf in `check`, which runs `bats --recursive test` from the
`bats` package the CLI now depends on, so a repository drops its own bats
dependency. On Windows it runs through Git's bash, since a bare `bash` there
can resolve to WSL's.

A monorepo root with suites under its own `test/` gets `//#test:bats:fast` in
`//#check`, for scripts that live outside every package, such as chezmoi's
`home/`.

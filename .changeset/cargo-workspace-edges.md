---
'@gtbuchanan/cli': patch
---

Rerun a Cargo workspace's lint and check only for changes they cover

The workspace's `lint` and `check` depended on JavaScript tasks that have no
command in it but hash every file in the repository, so an edit anywhere reran
the workspace's clippy and `cargo check`. They now depend on its Cargo tasks
alone. Run `gtb sync` to regenerate `turbo.json`.

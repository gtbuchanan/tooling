---
'@gtbuchanan/github-workflows': patch
---

Run `jdx/mise-action` v5.5.0 in `mise-setup`

Installing mise no longer fails on a Windows runner whose `MISE_DATA_DIR` sits
on another drive than the temp directory, or whose `PATH` finds an MSYS
`curl.exe` first, and a failed mise download now logs its HTTP status and
retries for longer.

The action now runs the mise binary it verified against its checksum, where
before a mise shim earlier on `PATH` could run in its place.

---
'@gtbuchanan/github-workflows': patch
---

Install mise v2026.12.1 in `mise-setup`

`mise-setup` sets `MISE_LOCKED=1`, and from v2026.11.8 a locked install also
rejects a `vfox:` tool download whose checksum differs from its `mise.lock`
entry.

mise v2026.11.15 removed the `ubi:` backend, so a `[tools]` entry that still
names `ubi:` now fails to install in CI. Switch it to `github:` and run
`mise lock`. The same release writes new lockfiles at format revision 5, which
`mise-setup` can now read.

Tool downloads no longer fail when GitHub's release CDN answers with its
nonstandard `618 jwt:expired` status, which mise used to save as the download.

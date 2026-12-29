---
'@gtbuchanan/github-workflows': patch
---

Allow the Unicode-3.0 license in `Dependency Review`

It is the permissive license of the Unicode data files, which `unicode-ident`
declares beside MIT OR Apache-2.0, so a Cargo lockfile holding nearly any
proc-macro crate no longer fails the license gate.

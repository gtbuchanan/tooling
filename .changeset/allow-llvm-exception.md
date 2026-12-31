---
'@gtbuchanan/github-workflows': patch
---

Allow `Apache-2.0 WITH LLVM-exception` in the shared license policy

`ar_archive_writer` declares it, and `insta` reaches it through `pest` 2.9, so a
Rust repository testing with `insta` failed Dependency Review. The exception
only adds permissions to Apache-2.0.

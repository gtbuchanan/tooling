---
'@gtbuchanan/cli': patch
---

Skip a repository URL that names no owner

A root `homepage` or `repository.url` such as a gist's parses as a hosted
repository with no owner. `gtb` now passes over it for the other URL, and
reports neither set when both lack one, instead of building release URLs with
a null owner.

---
'@gtbuchanan/cli': patch
---

`gtb publish` creates each GitHub release as a draft, uploads its assets, then
publishes it, so a run that dies partway can no longer leave a published
release missing its assets. A draft left by an earlier run, or by anyone else,
is deleted and replaced rather than published as found.

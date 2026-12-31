---
'@gtbuchanan/github-workflows': patch
---

Pass `ci.yml`'s Android leg when it writes no coverage

`Build (android)` failed in a repository whose only tests are Cargo's, since
Termux runs them without coverage and the upload required a report. It now
uploads whatever the run wrote, and the host legs still fail on a missing one.

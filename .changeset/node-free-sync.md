---
'@gtbuchanan/cli': patch
---

Support repositories that run gtb from mise with no package.json

`gtb sync` and `gtb verify` failed reading a root manifest such a repository
doesn't have. They now generate and check its mise fragment, `test:bats:fast`
and the aggregates included.

`gtb termux run` no longer requires a package manager. Where gtb comes from
the repository's mise pin, the container installs that one tool through mise
and runs the task's mise aggregate, taking the repository's other tools from
the Termux packages `--package` names.

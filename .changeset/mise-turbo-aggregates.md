---
'@gtbuchanan/cli': minor
---

Generate the mise aggregates, plus gtb's own tasks without turbo

`gtb sync` adds `check`, `build:ci`, `build`, `test:slow` and `test:e2e` to the
mise fragment, each running the tasks named into its categories (`lint:*`,
`test:*:fast` and the like), after `gtb turbo run` in a turbo build. A
single-package repository without turbo also gets gtb's own tasks and its
`generate:*` scripts, run ahead of the tasks reading generated sources, and mise
skips gtb's tasks while their inputs and outputs are unchanged. Any task the
repository defines itself is left out.

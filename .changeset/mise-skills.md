---
'@gtbuchanan/cli': major
---

Link a repository's own skills through mise instead of `deploy:skills`

Delete `.agents/skills/` and `.claude/skills/`, then run `pnpm install` and
`mise install` to recreate them, linked.

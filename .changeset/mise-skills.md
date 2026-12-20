---
'@gtbuchanan/cli': major
---

Link agent skills through mise and pnpm

`deploy:skills`, `gtb prepare` and the `skills-npm` peer are gone. Run
`pnpm gtb sync`, delete `.agents/skills/` and `.claude/skills/`, then run
`pnpm install` and `mise install` to recreate them, linked.

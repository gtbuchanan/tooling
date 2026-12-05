---
'@gtbuchanan/cli': minor
---

Share the vitest test tasks' cache between CI and local runs

`test:vitest:fast`, `test:vitest:slow` and `test:vitest:e2e` no longer hash
`CI`, so a result cached locally replays in CI and the reverse. Run `gtb sync`
to drop `CI` from their `env` in `turbo.json`.

In exchange, those tasks now fail a `.only` and a missing snapshot locally, as
vitest already did in CI. Forward `-u` to write new snapshots, or
`--allowOnly` to focus a test. A plain `vitest` run outside gtb keeps vitest's
own defaults.

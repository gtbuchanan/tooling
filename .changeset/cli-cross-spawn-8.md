---
'@gtbuchanan/cli': patch
---

Spawn commands through `cross-spawn` v8

On Windows, `gtb` now runs a batch file such as `pnpm.cmd` by its resolved
path with echo off, and reports a missing command as Node's own `ENOENT`
rather than through `cmd.exe`. A command `cmd.exe` can't run safely, one
containing a double quote, `^` or `%`, now throws a `TypeError` instead of
running.

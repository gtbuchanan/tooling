import { defineCommand } from 'citty';
import { rootNames } from '#src/core/command-names.js';
import { execCommand } from '#src/toolchains/termux/commands/exec.js';
import { taskCommand } from '#src/toolchains/termux/commands/task.js';

/**
 * `gtb termux` — runs commands in a Termux userland.
 */
export const termux = defineCommand({
  meta: {
    description: 'Run commands in a Termux userland',
    name: rootNames.termux,
  },
  subCommands: { exec: execCommand, run: taskCommand },
});

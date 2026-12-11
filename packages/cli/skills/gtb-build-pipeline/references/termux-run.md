# Termux userland (`gtb termux run`)

`gtb termux run -- <command>` runs a command in `termux/termux-docker`, for checking Android behavior from a host that isn't a Termux device. Each choice below replaces an obvious alternative that breaks.

**The image tag follows the Docker daemon's architecture**, read from `docker info`, not the host's. The daemon may be remote: the VM a Termux device reaches over ssh, or any `DOCKER_HOST`.

**The tree goes in as a tar on the container's stdin, never a bind mount.** gtb lists the files with `git ls-files --cached --others --exclude-standard`, drops tracked files deleted from the working tree, and archives them from the repository root. A bind mount names a path on the daemon's host, which a device's VM mostly lacks, and lets the container write back into the checkout. The listing also leaves out every ignored file, so the host platform's `node_modules` and build output stay out at any depth.

**The container starts as the `system` user.** Started as root, the image's entrypoint drops to that user through `su … env -i`, which discards every `-e` variable. Started as `system`, it runs the command directly with the environment intact. The image needs no `--privileged`.

**Only `CI` and the `TURBO_*` variables cross from the host**, each as a bare `-e NAME`, so docker reads the value from its own environment and a cache token never appears on a command line. When `TURBO_API` is among them, the container joins the host network, since a cache like the one `caching-for-turbo` serves listens on the runner's localhost. Without `CI`, `pnpm install` can fail in the container: `gtb prepare` exits non-zero when no coding agent is installed (#904).

**The container provisions itself before the command runs**, from a POSIX sh script gtb passes it, since a fresh container has no gtb. It installs `git`, `jq`, `mise`, `nodejs` and `npm` through `pkg`, with the default mirror chosen and the update and install retried together. A random mirror can time out or answer 404, and one caught mid-update serves a package list that no longer matches its index, so retrying only the install would reuse the stale one. When the repository pins pnpm in `packageManager` or `devEngines`, it installs that version from npm, where `@gtbuchanan/pnpm-termux-shim` expects it; a repository on pnpm with no version pinned fails. Last, the snapshot gets a git repository of its own, because turbo hashes a task's inputs through git and, without one, hashes every file, including the `node_modules` each install rewrites.

**termux-exec is armed with `-e LD_PRELOAD`**, so `#!/usr/bin/env` shebangs resolve. It hooks `execve` inside each process, so it has to be loaded from the first one: exporting it inside an already-running shell misses that shell's own execs.

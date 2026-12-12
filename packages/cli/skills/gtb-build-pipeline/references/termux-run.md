# Termux userland (`gtb termux exec`)

`gtb termux exec -- <command>` runs a command in `termux/termux-docker`, for checking Android behavior from a host that isn't a Termux device. Each choice below replaces an obvious alternative that breaks.

**The image tag follows the Docker daemon's architecture**, read from `docker info`, not the host's. The daemon may be remote: the VM a Termux device reaches over ssh, or any `DOCKER_HOST`.

**The tree goes in as a tar on the container's stdin, never a bind mount.** gtb lists the files with `git ls-files --cached --others --exclude-standard`, drops tracked files deleted from the working tree, and archives them from the repository root. A bind mount names a path on the daemon's host, which a device's VM mostly lacks, and lets the container write back into the checkout. The listing also leaves out every ignored file, so the host platform's `node_modules` and build output stay out at any depth.

**The container starts as the `system` user.** Started as root, the image's entrypoint drops to that user through `su … env -i`, which discards every `-e` variable. Started as `system`, it runs the command directly with the environment intact. The image needs no `--privileged`.

**termux-exec is armed with `-e LD_PRELOAD`**, so `#!/usr/bin/env` shebangs resolve. It hooks `execve` inside each process, so it has to be loaded from the first one: exporting it inside an already-running shell misses that shell's own execs.

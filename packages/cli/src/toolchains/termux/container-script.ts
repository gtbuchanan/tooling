/**
 * Where the container unpacks the streamed tree and runs the command.
 */
export const containerWorkDir = '/data/data/com.termux/files/home/work';

/**
 * The container side, in POSIX sh because a fresh container has no gtb to
 * run. It unpacks the tar on stdin into the directory named by its first
 * argument, provisions the container, then runs the rest of its arguments as
 * the command from there.
 *
 * It reads its configuration from the environment: `GTB_TERMUX_PACKAGES`,
 * the space-separated packages to install, `GTB_GLOBAL_PACKAGE`, a package
 * manager to install from npm, if any, `GTB_TERMUX_SETUP`, a repository
 * script to source before the command, if any, `GTB_TERMUX_INSTALL`, the
 * frozen dependency install to run after it, if any, and `GTB_TERMUX_OUTPUTS`,
 * the space-separated paths to copy out once the command ends.
 *
 * - The tree is unpacked first, before anything else can read stdin.
 * - With no mirror chosen, pkg picks one at random from every mirror Termux
 *   lists, and some time out or answer 404. The default mirror, a Cloudflare
 *   cache of the official repository, avoids those.
 * - The image's own packages are upgraded before the install, since they
 *   date from its weekly build and Termux supports no partial upgrade. A
 *   package rebuilt against a new library soname but depending on that
 *   library unversioned would otherwise install beside the image's old copy
 *   and fail to link, as a git built against OpenSSL 4 once did. A config
 *   file changed locally, such as `chosen_mirrors`, keeps its local copy
 *   rather than stopping the upgrade to ask.
 * - A mirror can still be caught mid-update, serving a package list that no
 *   longer matches its index. That clears once the cache catches up, so the
 *   upgrade, which updates the index first, and the install are retried
 *   together, with a growing wait; retrying only the install would reuse the
 *   stale index. Output is shown only when the last attempt fails.
 * - Recommended packages stay out: a package pulled in that way can fail the
 *   whole install, as an `openssh` build git recommends once did, answered
 *   with a 404 by two mirrors in a row.
 * - The tree gets a repository of its own. turbo works out a task's inputs
 *   through git, and without one hashes every file, the `node_modules` each
 *   install rewrites among them, so nothing spanning the root would hit its
 *   cache.
 * - The setup script is sourced rather than run, so what it exports, a PATH
 *   entry for a stub command say, reaches the command. It has to be POSIX sh,
 *   and its failure ends the run before the command.
 * - The dependency install follows the setup script, which can configure a
 *   registry it reads. Its words are left unquoted to split into arguments.
 * - The outputs directory exists from the start, so a run that fails before
 *   the command, in the install say, still leaves something to copy out.
 * - The outputs are copied to {@link containerOutputsDir} whether the command
 *   passed or failed, since a failed run's test results are the ones worth
 *   reading, and the script then exits with the command's code. Each output
 *   is left unquoted, so the shell expands globs in it from the tree's root.
 */
export const containerScript = `set -eu
work=$1
shift
out="$work-outputs"
mkdir -p "$work" "$out"
tar -C "$work" -xf -
cd "$work"

ln -s "$PREFIX/etc/termux/mirrors/default" "$PREFIX/etc/termux/chosen_mirrors"
log=$(mktemp)
attempt=1
until {
  pkg upgrade -y -o Dpkg::Options::=--force-confdef \\
    -o Dpkg::Options::=--force-confold &&
    pkg install -y --no-install-recommends $GTB_TERMUX_PACKAGES
} >"$log" 2>&1; do
  if [ "$attempt" -ge 4 ]; then
    cat "$log" >&2
    echo "gtb termux: package install failed $attempt times; giving up" >&2
    exit 1
  fi
  echo "gtb termux: package install failed; retrying in $((attempt * 30))s" >&2
  sleep $((attempt * 30))
  attempt=$((attempt + 1))
done

if [ -n "\${GTB_GLOBAL_PACKAGE:-}" ]; then
  npm install -g "$GTB_GLOBAL_PACKAGE" >"$log" 2>&1 || { cat "$log" >&2; exit 1; }
fi

git init -q
git add -A
git -c user.name=gtb -c user.email=gtb@localhost -c commit.gpgsign=false \\
  commit -q --no-verify -m 'Snapshot of the tree under test'

if [ -n "\${GTB_TERMUX_SETUP:-}" ]; then
  . "./$GTB_TERMUX_SETUP"
fi

if [ -n "\${GTB_TERMUX_INSTALL:-}" ]; then
  $GTB_TERMUX_INSTALL
fi

status=0
"$@" || status=$?

for match in \${GTB_TERMUX_OUTPUTS:-}; do
  [ -e "$match" ] || continue
  mkdir -p "$out/$(dirname "$match")"
  cp -R "$match" "$out/$(dirname "$match")/"
done

exit "$status"
`;

/**
 * Where the container script leaves the outputs it was asked for, at the same
 * paths they had under {@link containerWorkDir}.
 */
export const containerOutputsDir = `${containerWorkDir}-outputs`;

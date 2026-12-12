# shellcheck shell=sh
#
# Setup for gtb termux run, which sources this before build:ci in CI's
# Build (android) job, or locally with --setup.
#
# typecheck:pkl and pack:pkl run pkl, which Termux doesn't package and mise
# can't install there: the release binary is glibc-linked. glibc-runner's
# loader runs it, as dotfiles does on a device. The download is the one
# mise.lock pins for linux-arm64, checked against the checksum it records,
# since apple/pkl publishes none.
#
# Sourced, so the PATH entry for the wrapper reaches the command. A device
# with pkl already on PATH skips all of it.

if ! command -v pkl >/dev/null; then
  if [ "$(uname -m)" != aarch64 ]; then
    echo "termux-setup: pkl's lock entry covers aarch64 alone, not $(uname -m)" >&2
    exit 1
  fi

  # glibc-repo adds the repository glibc-runner comes from, so the index has
  # to be refreshed between the two installs.
  pkg install -y glibc-repo >/dev/null 2>&1
  pkg update -y >/dev/null 2>&1
  pkg install -y --no-install-recommends glibc-runner >/dev/null 2>&1

  pkl_entry() {
    awk -v key="$1" '
      /^\[tools\.pkl\."platforms\.linux-arm64"\]/ { found = 1; next }
      /^\[/ { found = 0 }
      found && $1 == key { gsub(/"/, "", $3); print $3 }
    ' .config/mise.lock
  }
  pkl_url=$(pkl_entry url)
  pkl_checksum=$(pkl_entry checksum)

  pkl_dir="$HOME/.local/share/pkl"
  mkdir -p "$pkl_dir" "$HOME/.local/bin"
  curl -fsSL "$pkl_url" -o "$pkl_dir/pkl"
  echo "${pkl_checksum#sha256:}  $pkl_dir/pkl" | sha256sum -c - >/dev/null
  chmod +x "$pkl_dir/pkl"
  # Points the binary's ELF interpreter at Termux's glibc loader; running it
  # through grun as well is what gets it past bionic's libc.
  grun -c "$pkl_dir/pkl"
  printf '#!/data/data/com.termux/files/usr/bin/sh\nexec grun "%s" "$@"\n' \
    "$pkl_dir/pkl" >"$HOME/.local/bin/pkl"
  chmod +x "$HOME/.local/bin/pkl"
  PATH="$HOME/.local/bin:$PATH"
  export PATH
fi

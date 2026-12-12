/**
 * The commands a native run needs, for a repository that is a Cargo workspace
 * or not: the tools a container would install, checked by command rather
 * than package, since several Termux packages provide some of them, such as
 * `nodejs` and `nodejs-lts` both providing `node`. Rust's standard library
 * for the device's own target comes with `rust`, so only `cargo` is checked.
 */
export const nativeCommands = (isCargoWorkspace: boolean): readonly string[] => [
  'git',
  'jq',
  'mise',
  'node',
  'npm',
  ...(isCargoWorkspace ? ['cargo'] : []),
];

/*
 * The package to suggest for each command whose package is named otherwise.
 */
const commandPackages: Readonly<Record<string, string>> = {
  cargo: 'rust',
  node: 'nodejs',
};

/**
 * The Termux package to suggest for a missing `command`.
 */
export const packageFor = (command: string): string => commandPackages[command] ?? command;

/**
 * The `dpkg-query -W` format {@link missingPackages} reads: each package's
 * name and status, tab-separated, one per line.
 */
export const dpkgFormat = '${Package}\t${db:Status-Status}\n';

/**
 * The packages in `requested` that `dpkgOutput`, from `dpkg-query -W` with
 * {@link dpkgFormat}, does not report installed. A package removed without
 * being purged is still listed, under another status, so being listed is not
 * enough.
 */
export const missingPackages = (
  requested: readonly string[],
  dpkgOutput: string,
): readonly string[] => {
  const installed = new Set(
    dpkgOutput
      .split('\n')
      .map(line => line.split('\t'))
      .filter(([, status]) => status === 'installed')
      .map(([name]) => name),
  );

  return requested.filter(name => !installed.has(name));
};

/**
 * The native side of `gtb termux exec` on a Termux device: sources the setup
 * script named by its first argument, then runs the install its second holds,
 * each if not empty, then runs the rest as the command. As in the container,
 * the setup script is sourced so what it exports reaches the command, and the
 * install follows it so a registry it configures applies; the install's words
 * are left unquoted to split into arguments.
 */
export const nativeScript = `set -eu
setup=$1
install=$2
shift 2
if [ -n "$setup" ]; then
  . "./$setup"
fi
if [ -n "$install" ]; then
  $install
fi
exec "$@"
`;

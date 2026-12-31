const hostPattern = /^host: (?<target>\S+)$/mv;

/**
 * The host target in `rustc -vV` output.
 */
export const hostTargetOf = (output: string): string | undefined =>
  hostPattern.exec(output)?.groups?.['target'];

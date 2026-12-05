interface Pin {
  /**
   * The flag gtb passes when the caller sets none of {@link Pin.names}.
   */
  readonly flag: string;
  /**
   * Every spelling of the option, without `=value`.
   */
  readonly names: readonly string[];
}

/*
 * vitest switches these on its own CI detection: outside CI a `.only` runs
 * one test and passes, and a missing snapshot is written and passes. The test
 * tasks don't hash CI, so a result cached on either side replays on the
 * other, and that is sound only while a run means the same thing on both.
 */
const pins: readonly Pin[] = [
  { flag: '--allowOnly=false', names: ['--allowOnly', '--no-allowOnly'] },
  { flag: '--update=none', names: ['-u', '--update'] },
];

const optionName = (arg: string): string => arg.split('=', 1)[0] ?? arg;

/**
 * Returns the vitest flags that pin its CI-dependent defaults, omitting any
 * option the caller's own arguments already set. vitest rejects an option
 * given twice rather than letting the later one win, so an override such as
 * `-u` has to replace the pin rather than follow it.
 * @param rawArgs - Arguments forwarded to vitest after the pinned flags.
 */
export const pinnedCiDefaults = (rawArgs: readonly string[]): readonly string[] => {
  const given = new Set(rawArgs.map(optionName));
  return pins
    .filter(pin => pin.names.every(name => !given.has(name)))
    .map(pin => pin.flag);
};

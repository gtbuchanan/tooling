import path from 'node:path';
import * as v from 'valibot';
import type {
  BinaryArchivePlan,
  PlannedEntry,
  PlannedGenerator,
} from '#src/toolchains/rust/commands/pack-binaries.js';

const ArtifactSchema = v.object({
  executable: v.string(),
  reason: v.literal('compiler-artifact'),
});

const parseJson = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/**
 * The binaries cargo's JSON messages in `stdout` report it built, wherever
 * it built them.
 */
export const executablesOf = (stdout: string): readonly string[] =>
  stdout
    .split('\n')
    .map(line => v.safeParse(ArtifactSchema, parseJson(line)))
    .filter(result => result.success)
    .map(({ output }) => path.normalize(output.executable));

const unbuiltOf = (
  { name, source }: Pick<PlannedEntry, 'name' | 'source'>,
  executables: readonly string[],
  strays: readonly string[],
): string | undefined => {
  if (executables.includes(path.normalize(source))) {
    return undefined;
  }

  const elsewhere = strays.find(executable => path.basename(executable) === name);

  return elsewhere === undefined
    ? `cargo built no ${name} into ${path.dirname(source)}`
    : `cargo built ${name} into ${path.dirname(elsewhere)} rather than ` +
      `${path.dirname(source)}; pack:cargo:binaries builds the host's generators ` +
      'without --target, so set no build.target';
};

// What a generator runs, under the name cargo writes it as
const programEntryOf = ({ executable }: PlannedGenerator): Pick<PlannedEntry, 'name' | 'source'> =>
  ({ name: path.basename(executable), source: executable });

/**
 * Fails unless cargo's JSON messages in `stdout` report building each
 * binary `archives` pack, and each program their generators run, where the
 * plan reads it.
 * @remarks
 * The generators' host build takes no `--target`, so a configured
 * build.target builds it elsewhere, and the file the plan reads could be a
 * stale build. A binary counts as built elsewhere only where the plan reads
 * none there, since the host build and the target's build make the same
 * names.
 */
export const checkBuilt = (archives: readonly BinaryArchivePlan[], stdout: string): void => {
  const executables = executablesOf(stdout);
  const expected = archives.flatMap(({ entries, generate: generators }) => [
    ...entries.filter(({ isExecutable }) => isExecutable),
    ...generators.map(programEntryOf),
  ]);
  const sources = new Set(expected.map(({ source }) => path.normalize(source)));
  const strays = executables.filter(executable => !sources.has(executable));
  const problems = expected
    .map(entry => unbuiltOf(entry, executables, strays))
    .filter(problem => problem !== undefined);
  if (problems.length > 0) {
    throw new Error(problems.join('; '));
  }
};

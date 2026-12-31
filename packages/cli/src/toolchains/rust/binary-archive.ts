import path from 'node:path';
import * as v from 'valibot';
import { localeComparer } from '#src/core/sort.js';

/**
 * A file a crate's binary archive carries beside its binaries.
 */
export interface IncludedFile {
  /**
   * Its path in the archive: the path the crate lists, relative to the crate.
   */
  readonly name: string;
  readonly source: string;
}

/**
 * A command that prints files a crate's binary archive carries, run with
 * one of the crate's own binaries.
 */
export interface Generator {
  readonly args: readonly string[];
  /**
   * The files it writes, each a plain file name: its path in the archive.
   */
  readonly artifacts: readonly string[];
  /**
   * The crate's `[[bin]]` target it runs, which the archive needn't pack.
   */
  readonly bin: string;
}

/**
 * What a crate's `[package.metadata.gtb.binaries]` table asks for.
 *
 * - `none`: the crate declares no table, so it ships no binary archives.
 * - `archived`: the binaries to archive, sorted, the files to put beside
 *   them, and the commands that generate more.
 * - `invalid`: a table gtb can't follow, with why.
 */
export type BinaryArchive =
  | { readonly kind: 'none' }
  | {
    readonly bins: readonly string[];
    readonly generate: readonly Generator[];
    readonly include: readonly IncludedFile[];
    readonly kind: 'archived';
    /**
     * The Rust targets it archives binaries for, sorted.
     */
    readonly targets: readonly string[];
  }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * What `binaryArchiveOf` reads of a crate.
 */
export interface ArchivedPackage {
  readonly manifestPath: string;
  /**
   * Its `[package.metadata]`, as cargo reports it.
   */
  readonly metadata: unknown;
  readonly name: string;
}

const StringsSchema = v.array(v.string());

// gtb's table among the crate's metadata, which other tools share
const OptInSchema = v.object({
  gtb: v.object({ binaries: v.unknown() }),
});

const NonEmptyStringsSchema = v.pipe(StringsSchema, v.minLength(1));

const GeneratorTableSchema = v.object({
  artifacts: NonEmptyStringsSchema,
  build: v.tupleWithRest([v.string()], v.string()),
});

type GeneratorTable = v.InferOutput<typeof GeneratorTableSchema>;

const BinariesTableSchema = v.object({
  bins: v.optional(StringsSchema),
  generate: v.optional(v.array(GeneratorTableSchema)),
  include: v.optional(StringsSchema),
  targets: v.optional(StringsSchema),
});

type BinariesTable = v.InferOutput<typeof BinariesTableSchema>;

const isInside = (relative: string): boolean => {
  const normalized = path.posix.normalize(relative);

  return !path.isAbsolute(relative) && normalized !== '..' && !normalized.startsWith('../');
};

/*
 * A backslash or drive colon, which Windows alone reads as a separator or a
 * drive: `..\x` would pass the POSIX check below and leave the crate there
 */
const windowsPathPattern = /[:\\]/v;

/*
 * Each table's command resolved to the crate's binary it runs, so the
 * release build makes it; anything else would be whatever the runner's PATH
 * holds. The first problem wins.
 */
const generatorsOf = (
  crate: string,
  tables: readonly GeneratorTable[],
  binaries: readonly string[],
): readonly Generator[] | string => {
  const generators = tables.map(({ artifacts, build }) => {
    const [bin, ...args] = build;

    return { args, artifacts, bin };
  });
  const foreign = generators.find(({ bin }) => !binaries.includes(bin));

  return foreign === undefined
    ? generators
    : `${crate}: binaries generates with ${foreign.bin}, which is no [[bin]] target`;
};

// Any separator, on any platform
const separatorPattern = /[\/:\\]/v;

// A generated file is written into a scratch directory, so its name is all it has
const isPlainFileName = (file: string): boolean =>
  !['', '.', '..'].includes(file) && !separatorPattern.test(file);

/*
 * Every name the archive holds, a binary under its Windows name too and an
 * included file under the path it extracts to, so no file is packed twice
 * under one name. Case is folded, since Windows and macOS write the scratch
 * directory and extract the archive without it.
 */
const folded = (name: string): string => name.toLowerCase();

const repeatedOf = (
  bins: readonly string[],
  include: readonly string[],
  generate: readonly Generator[],
): string | undefined => {
  const taken = new Set([
    ...bins,
    ...bins.map(bin => `${bin}.exe`),
    ...include.map(file => path.posix.normalize(file)),
  ].map(folded));

  return generate.flatMap(({ artifacts }) => artifacts).find((artifact) => {
    const isTaken = taken.has(folded(artifact));
    taken.add(folded(artifact));

    return isTaken;
  });
};

const generateProblemOf = (
  name: string,
  bins: readonly string[],
  include: readonly string[],
  generate: readonly Generator[],
): string | undefined => {
  const unplain = generate
    .flatMap(({ artifacts }) => artifacts)
    .find(file => !isPlainFileName(file));
  if (unplain !== undefined) {
    return `${name}: binaries generates ${unplain}, which is no plain file name`;
  }

  const repeated = repeatedOf(bins, include, generate);

  return repeated === undefined ? undefined : `${name}: binaries packs ${repeated} twice`;
};

const binsProblemOf = (
  name: string,
  bins: readonly string[],
  binaries: readonly string[],
): string | undefined => {
  const unknown = bins.find(bin => !binaries.includes(bin));
  if (unknown !== undefined) {
    return `${name}: binaries names ${unknown}, which is no [[bin]] target`;
  }

  return bins.length === 0 ? `${name}: binaries has no [[bin]] target to archive` : undefined;
};

// What a turbo task name and an archive name can carry, which every Rust target triple is
const targetPattern = /^[\w.\-]+$/v;

/*
 * The targets sorted once each, or why not. Every archive is for a declared
 * target, so a table without one would archive nothing.
 */
const targetsOf = (name: string, targets: readonly string[]): readonly string[] | string => {
  if (targets.length === 0) {
    return `${name}: binaries declares no targets to archive for`;
  }

  const unnamable = targets.find(target => !targetPattern.test(target));

  return unnamable === undefined
    ? [...new Set(targets)].toSorted(localeComparer)
    : `${name}: binaries declares target ${unnamable}, which takes letters, digits, _, . ` +
      'and - alone';
};

const includeProblemOf = (name: string, include: readonly string[]): string | undefined => {
  const foreign = include.find(file => windowsPathPattern.test(file));
  if (foreign !== undefined) {
    return `${name}: binaries includes ${foreign}, which takes / separators and no drive`;
  }

  const outside = include.find(file => !isInside(file));

  return outside === undefined
    ? undefined
    : `${name}: binaries includes ${outside}, outside the crate`;
};

// The generators the tables resolve to, or the first problem with them
const checkedGeneratorsOf = (
  name: string,
  tables: readonly GeneratorTable[],
  { binaries, bins, include }: {
    readonly binaries: readonly string[];
    readonly bins: readonly string[];
    readonly include: readonly string[];
  },
): readonly Generator[] | string => {
  const generate = generatorsOf(name, tables, binaries);

  return typeof generate === 'string'
    ? generate
    : generateProblemOf(name, bins, include, generate) ?? generate;
};

/*
 * An included file stays inside the crate, since it is checked in beside
 * the crate's sources and its archive path is the one the crate lists.
 */
const archivedOf = (
  { manifestPath, name }: ArchivedPackage,
  binaries: readonly string[],
  table: BinariesTable,
): BinaryArchive => {
  const bins = table.bins?.toSorted(localeComparer) ?? binaries;
  const include = table.include ?? [];
  const listProblem = binsProblemOf(name, bins, binaries) ?? includeProblemOf(name, include);
  if (listProblem !== undefined) {
    return { kind: 'invalid', message: listProblem };
  }

  const generate = checkedGeneratorsOf(name, table.generate ?? [], { binaries, bins, include });
  if (typeof generate === 'string') {
    return { kind: 'invalid', message: generate };
  }

  const targets = targetsOf(name, table.targets ?? []);
  if (typeof targets === 'string') {
    return { kind: 'invalid', message: targets };
  }

  const dir = path.dirname(manifestPath);

  return {
    bins,
    generate,
    include: include.map(file => ({ name: file, source: path.join(dir, file) })),
    kind: 'archived',
    targets,
  };
};

/**
 * What a crate's `[package.metadata.gtb.binaries]` table asks for, given the
 * names of the crate's `[[bin]]` targets.
 * @remarks
 * A crate opts in with the table, apart from its `publish` setting.
 */
export const binaryArchiveOf = (
  crate: ArchivedPackage,
  binaries: readonly string[],
): BinaryArchive => {
  const optIn = v.safeParse(OptInSchema, crate.metadata);
  if (!optIn.success) {
    return { kind: 'none' };
  }

  const table = v.safeParse(BinariesTableSchema, optIn.output.gtb.binaries);

  return table.success
    ? archivedOf(crate, binaries, table.output)
    : {
        kind: 'invalid',
        message: `${crate.name}: [package.metadata.gtb.binaries] takes bins, include ` +
          'and targets as lists of strings, and generate as tables of build and ' +
          'artifacts lists, neither empty',
      };
};

const IncludedFileSchema = v.object({ name: v.string(), source: v.string() });

const GeneratorSchema = v.object({
  args: StringsSchema,
  artifacts: StringsSchema,
  bin: v.string(),
});

/**
 * The probe's schema for a {@link BinaryArchive}.
 */
export const BinaryArchiveSchema = v.variant('kind', [
  v.object({ kind: v.literal('none') }),
  v.object({
    bins: StringsSchema,
    generate: v.array(GeneratorSchema),
    include: v.array(IncludedFileSchema),
    kind: v.literal('archived'),
    targets: StringsSchema,
  }),
  v.object({ kind: v.literal('invalid'), message: v.string() }),
]);

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, it } from 'vitest';
import { configure } from '#src/index.js';

const commented = '{\n  // A comment\n  "extends": []\n}\n';

/**
 * Builds a configured ESLint instance over an empty directory and returns
 * a function linting a commented JSON object as the given path in it,
 * resolving to the messages of the errors that stopped the parse.
 */
const createParseErrorLinter = async (): Promise<(file: string) => Promise<string[]>> => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'gtb-json-'));
  const eslint = new ESLint({
    cwd,
    overrideConfig: await configure({ gitignore: false, onlyWarn: false }),
    overrideConfigFile: true,
  });

  return async (file: string) => {
    const results = await eslint.lintText(commented, { filePath: path.join(cwd, file) });

    return results.flatMap(({ messages }) =>
      messages.filter(({ fatal }) => fatal === true).map(({ message }) => message));
  };
};

describe.concurrent('json', () => {
  it.for([
    '.github/renovate.json',
    '.renovaterc.json',
    'default.json',
    'renovate.json',
  ])('allows comments in the Renovate config %s', async (file, { expect }) => {
    const parseErrorsOf = await createParseErrorLinter();

    await expect(parseErrorsOf(file)).resolves.toStrictEqual([]);
  });

  it('rejects comments in other JSON', async ({ expect }) => {
    const parseErrorsOf = await createParseErrorLinter();

    await expect(parseErrorsOf('data.json')).resolves.not.toStrictEqual([]);
  });
});

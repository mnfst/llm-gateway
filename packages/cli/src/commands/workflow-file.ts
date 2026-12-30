import * as fs from 'fs';
import * as path from 'path';
import { CliIo } from '../context';
import { CliError } from '../errors';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readText(io: CliIo, file: string): Promise<string> {
  if (file === '-') return io.readStdin();
  try {
    return fs.readFileSync(path.resolve(file), 'utf8');
  } catch {
    throw new CliError('file_not_found', `Cannot read ${path.resolve(file)}`);
  }
}

/**
 * The workflow definition in a JSON file, or on stdin for "-". The file holds
 * a definition ({ version, start, nodes }) or what `mnfst workflow show`
 * printed, whose `definition` is then taken: show, edit, set.
 */
export async function readDefinitionFile(
  io: CliIo,
  file: string,
): Promise<Record<string, unknown>> {
  const text = await readText(io, file);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError(
      'invalid_json',
      `${file === '-' ? 'The input' : file} is not valid JSON`,
      'Start from the definition mnfst workflow show <agent> prints',
    );
  }
  const definition =
    isObject(parsed) && isObject(parsed['definition']) ? parsed['definition'] : parsed;
  if (!isObject(definition)) {
    throw new CliError(
      'invalid_definition',
      'A workflow definition is a JSON object: { "version": 1, "start": "...", "nodes": [...] }',
      'Start from the definition mnfst workflow show <agent> prints',
    );
  }
  return definition;
}

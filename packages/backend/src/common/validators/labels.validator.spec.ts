import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IsAllowedLabels, IsLabelNames, IsLabels, IsOptionalNotNull } from './labels.validator';

class Probe {
  @IsLabels()
  labels?: unknown;

  @IsLabels(1)
  small?: unknown;

  @IsAllowedLabels()
  allowed?: unknown;

  @IsLabelNames()
  names?: unknown;
}

async function errorsFor(input: Record<string, unknown>): Promise<string[]> {
  const probe = plainToInstance(Probe, { labels: {}, small: {}, allowed: {}, names: [], ...input });
  const errors = await validate(probe);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('IsLabels', () => {
  it('accepts a valid map', async () => {
    await expect(errorsFor({ labels: { project: 'web', team: 'growth' } })).resolves.toEqual([]);
  });

  it('names the problem', async () => {
    await expect(errorsFor({ labels: { 'my project': 'x' } })).resolves.toEqual([
      'labels: The label name "my project" contains a space.',
    ]);
    const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`n${i}`, 'v']));
    await expect(errorsFor({ labels: eleven })).resolves.toEqual([
      'labels: A key holds at most 10 labels, and this one would hold 11.',
    ]);
  });

  it('refuses a reserved name (LEAD-D9)', async () => {
    await expect(errorsFor({ labels: { prototype: 'x' } })).resolves.toEqual([
      'labels: The label name "prototype" is reserved.',
    ]);
  });

  it('honours a custom maximum', async () => {
    await expect(errorsFor({ small: { a: '1', b: '2' } })).resolves.toEqual([
      'small: A key holds at most 1 labels, and this one would hold 2.',
    ]);
  });
});

describe('IsAllowedLabels', () => {
  it('accepts a valid map and names a problem', async () => {
    await expect(errorsFor({ allowed: { project: ['demo'] } })).resolves.toEqual([]);
    await expect(errorsFor({ allowed: { project: [] } })).resolves.toEqual([
      'allowed: The allowed values of "project" must be a non-empty list.',
    ]);
  });
});

describe('IsLabelNames', () => {
  it('accepts valid names', async () => {
    await expect(errorsFor({ names: ['project', 'team-1', 'a'.repeat(40)] })).resolves.toEqual([]);
  });

  it.each([
    [['ok', 'My Project'], 'names: The label name "My Project" contains a space.'],
    [['Project'], 'names: The label name "Project" has uppercase letters, use lowercase.'],
    [['prototype'], 'names: The label name "prototype" is reserved.'],
    [['-x'], expect.stringContaining('names: The label name "-x" can only use')],
    [['a'.repeat(41)], `names: The label name "${'a'.repeat(41)}" is longer than 40 characters.`],
    [[''], 'names: A label name is empty.'],
    [[7], 'names: A label name must be a string.'],
    ['project', 'names: Label names must be a list.'],
  ])('refuses %p', async (names, message) => {
    await expect(errorsFor({ names })).resolves.toEqual([message]);
  });
});

describe('IsOptionalNotNull', () => {
  class OptionalProbe {
    @IsOptionalNotNull()
    @IsLabels()
    labels?: unknown;
  }

  async function messages(input: Record<string, unknown>): Promise<string[]> {
    const errors = await validate(plainToInstance(OptionalProbe, input));
    return errors.flatMap((e) => Object.values(e.constraints ?? {}));
  }

  it('skips an absent field and validates a null one', async () => {
    await expect(messages({})).resolves.toEqual([]);
    await expect(messages({ labels: null })).resolves.toEqual([
      'labels: Labels must be an object of name: value pairs.',
    ]);
  });
});

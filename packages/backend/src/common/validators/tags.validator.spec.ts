import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IsTagFilters, IsTagNames, IsTags, IsOptionalNotNull } from './tags.validator';

class Probe {
  @IsTags()
  tags?: unknown;

  @IsTags(1)
  small?: unknown;

  @IsTagNames()
  names?: unknown;
}

async function errorsFor(input: Record<string, unknown>): Promise<string[]> {
  const probe = plainToInstance(Probe, { tags: {}, small: {}, names: [], ...input });
  const errors = await validate(probe);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('IsTags', () => {
  it('accepts a valid map', async () => {
    await expect(errorsFor({ tags: { project: 'web', team: 'growth' } })).resolves.toEqual([]);
  });

  it('names the problem', async () => {
    await expect(errorsFor({ tags: { 'my project': 'x' } })).resolves.toEqual([
      'tags: The tag name "my project" contains a space.',
    ]);
    const over = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, 'v']));
    await expect(errorsFor({ tags: over })).resolves.toEqual([
      'tags: A key holds at most 100 tags, and this one would hold 101.',
    ]);
  });

  it('refuses a reserved name (LEAD-D9)', async () => {
    await expect(errorsFor({ tags: { prototype: 'x' } })).resolves.toEqual([
      'tags: The tag name "prototype" is reserved.',
    ]);
  });

  it('honours a custom maximum', async () => {
    await expect(errorsFor({ small: { a: '1', b: '2' } })).resolves.toEqual([
      'small: A key holds at most 1 tags, and this one would hold 2.',
    ]);
  });
});

describe('IsTagNames', () => {
  it('accepts valid names', async () => {
    await expect(errorsFor({ names: ['project', 'team-1', 'a'.repeat(40)] })).resolves.toEqual([]);
  });

  it.each([
    [['ok', 'My Project'], 'names: The tag name "My Project" contains a space.'],
    [['Project'], 'names: The tag name "Project" has uppercase letters, use lowercase.'],
    [['prototype'], 'names: The tag name "prototype" is reserved.'],
    [['-x'], expect.stringContaining('names: The tag name "-x" can only use')],
    [['a'.repeat(41)], `names: The tag name "${'a'.repeat(41)}" is longer than 40 characters.`],
    [[''], 'names: A tag name is empty.'],
    [[7], 'names: A tag name must be a string.'],
    ['project', 'names: Tag names must be a list.'],
  ])('refuses %p', async (names, message) => {
    await expect(errorsFor({ names })).resolves.toEqual([message]);
  });
});

describe('IsOptionalNotNull', () => {
  class OptionalProbe {
    @IsOptionalNotNull()
    @IsTags()
    tags?: unknown;
  }

  async function messages(input: Record<string, unknown>): Promise<string[]> {
    const errors = await validate(plainToInstance(OptionalProbe, input));
    return errors.flatMap((e) => Object.values(e.constraints ?? {}));
  }

  it('skips an absent field and validates a null one', async () => {
    await expect(messages({})).resolves.toEqual([]);
    await expect(messages({ tags: null })).resolves.toEqual([
      'tags: Tags must be an object of name: value pairs.',
    ]);
  });
});

class FilterProbe {
  @IsTagFilters()
  tag_filters?: unknown;

  @IsTagFilters(1)
  one?: unknown;
}

async function filterErrors(input: Record<string, unknown>): Promise<string[]> {
  const probe = plainToInstance(FilterProbe, { tag_filters: {}, one: {}, ...input });
  const errors = await validate(probe);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('IsTagFilters', () => {
  it('accepts a valid filter and a platform filter', async () => {
    await expect(filterErrors({ tag_filters: { project: 'website' } })).resolves.toEqual([]);
    await expect(
      filterErrors({ tag_filters: { '@platform': ['openclaw', 'hermes'] } }),
    ).resolves.toEqual([]);
  });

  it('refuses a comma in a value and an unknown platform', async () => {
    await expect(filterErrors({ tag_filters: { project: 'a,b' } })).resolves.toEqual([
      'tag filters: The value of "project" contains a comma.',
    ]);
    await expect(filterErrors({ tag_filters: { '@platform': 'nope' } })).resolves.toEqual([
      'tag filters: Unknown platform: nope.',
    ]);
  });

  it('names the problem', async () => {
    await expect(filterErrors({ tag_filters: { Team: 'x' } })).resolves.toEqual([
      'tag filters: The tag name "Team" has uppercase letters, use lowercase.',
    ]);
    // Several values of one name are allowed (OR); an empty list is not.
    await expect(filterErrors({ tag_filters: { team: ['a', 'b'] } })).resolves.toEqual([]);
    await expect(filterErrors({ tag_filters: { team: [] } })).resolves.toEqual([
      'tag filters: The filter on "team" has no value.',
    ]);
    await expect(filterErrors({ tag_filters: 'team=a' })).resolves.toEqual([
      'tag filters: Tag filters must be an object of name: value pairs.',
    ]);
  });

  it('honours a custom maximum', async () => {
    await expect(filterErrors({ one: { a: '1', b: '2' } })).resolves.toEqual([
      'tag filters: A filter holds at most 1 tags, and this one holds 2.',
    ]);
  });
});

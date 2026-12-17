import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PLATFORM_FILTER_KEY } from 'manifest-shared';
import { GroupedRangeQueryDto, TagRangeQueryDto, groupByTagName } from './tag-query.dto';

async function messages<T extends object>(cls: new () => T, input: object): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, input));
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('groupByTagName', () => {
  it('reads the tag name of tag.<name>', () => {
    expect(groupByTagName('tag.team')).toBe('team');
  });

  it('answers the platform filter key for platform', () => {
    expect(groupByTagName('platform')).toBe(PLATFORM_FILTER_KEY);
  });

  it('answers undefined for key or no value', () => {
    expect(groupByTagName('key')).toBeUndefined();
    expect(groupByTagName(undefined)).toBeUndefined();
  });
});

describe('GroupedRangeQueryDto', () => {
  it.each(['key', 'platform', 'tag.team'])('accepts group_by=%s', async (groupBy) => {
    await expect(messages(GroupedRangeQueryDto, { group_by: groupBy })).resolves.toEqual([]);
  });

  it.each(['provider', 'tag.constructor', 'tag.Team'])('refuses group_by=%s', async (groupBy) => {
    await expect(messages(GroupedRangeQueryDto, { group_by: groupBy })).resolves.toEqual([
      'group_by must be "key", "platform" or "tag.<name>", with a lowercase tag name.',
    ]);
  });
});

describe('TagRangeQueryDto', () => {
  it('accepts tag and platform filters', async () => {
    await expect(
      messages(TagRangeQueryDto, {
        tag_filters: { team: 'growth', [PLATFORM_FILTER_KEY]: ['openclaw', 'hermes'] },
      }),
    ).resolves.toEqual([]);
  });

  it('refuses an unknown platform', async () => {
    await expect(
      messages(TagRangeQueryDto, { tag_filters: { [PLATFORM_FILTER_KEY]: 'nope' } }),
    ).resolves.toEqual(['tag filters: Unknown platform: nope.']);
  });
});

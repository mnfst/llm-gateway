import { IsOptional, Matches } from 'class-validator';
import {
  ANALYTICS_GROUP_BY_PATTERN,
  PLATFORM_FILTER_KEY,
  PLATFORM_GROUP_BY,
  TAG_FILTER_PARAM_PREFIX,
  type TagFilters,
} from 'manifest-shared';
import { RangeQueryDto } from '../../common/dto/range-query.dto';
import { IsTagFilters } from '../../common/validators/tags.validator';

/**
 * A range query that also filters by tag (C9, C14). The URL carries
 * `tag.<name>=<value>`; the query parser gathers those into `tag_filters`.
 */
export class TagRangeQueryDto extends RangeQueryDto {
  @IsOptional()
  @IsTagFilters()
  tag_filters?: TagFilters;
}

/** A tag-filtered range query whose series are grouped by key or by one tag name. */
export class GroupedRangeQueryDto extends TagRangeQueryDto {
  @IsOptional()
  @Matches(ANALYTICS_GROUP_BY_PATTERN, {
    message: 'group_by must be "key", "platform" or "tag.<name>", with a lowercase tag name.',
  })
  group_by?: string;
}

/**
 * The series group of a `group_by` value: a tag name, PLATFORM_FILTER_KEY for
 * `platform` (a key no tag name can take), or undefined for `key` or no value.
 */
export function groupByTagName(groupBy: string | undefined): string | undefined {
  if (groupBy === PLATFORM_GROUP_BY) return PLATFORM_FILTER_KEY;
  return groupBy?.startsWith(TAG_FILTER_PARAM_PREFIX)
    ? groupBy.slice(TAG_FILTER_PARAM_PREFIX.length)
    : undefined;
}

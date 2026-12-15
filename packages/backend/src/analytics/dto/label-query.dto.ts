import { IsOptional, Matches } from 'class-validator';
import {
  ANALYTICS_GROUP_BY_PATTERN,
  LABEL_FILTER_PARAM_PREFIX,
  type Labels,
} from 'manifest-shared';
import { RangeQueryDto } from '../../common/dto/range-query.dto';
import { IsLabelFilters } from '../../common/validators/labels.validator';

/**
 * A range query that also filters by label (C9, C14). The URL carries
 * `label.<name>=<value>`; the query parser gathers those into `label_filters`.
 */
export class LabelRangeQueryDto extends RangeQueryDto {
  @IsOptional()
  @IsLabelFilters()
  label_filters?: Labels;
}

/** A label-filtered range query whose series are grouped by key or by one label name. */
export class GroupedRangeQueryDto extends LabelRangeQueryDto {
  @IsOptional()
  @Matches(ANALYTICS_GROUP_BY_PATTERN, {
    message: 'group_by must be "key" or "label.<name>", with a lowercase label name.',
  })
  group_by?: string;
}

/** The label name a `group_by` value groups by, or undefined for `key` or no value. */
export function groupByLabelName(groupBy: string | undefined): string | undefined {
  return groupBy?.startsWith(LABEL_FILTER_PARAM_PREFIX)
    ? groupBy.slice(LABEL_FILTER_PARAM_PREFIX.length)
    : undefined;
}

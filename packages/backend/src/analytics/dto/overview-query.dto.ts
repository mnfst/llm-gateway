import { IsIn, IsOptional } from 'class-validator';
import { TagRangeQueryDto } from './tag-query.dto';

export class OverviewQueryDto extends TagRangeQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  fast?: string;
}

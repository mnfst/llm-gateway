import { IsIn, IsOptional } from 'class-validator';
import { LabelRangeQueryDto } from './label-query.dto';

export class OverviewQueryDto extends LabelRangeQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  fast?: string;
}

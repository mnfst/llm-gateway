import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { MODEL_OVERVIEW_RANGES, type ModelOverviewRange } from 'manifest-shared';

/** The window of a model's usage, and the connection or key it is narrowed to. */
export class ModelOverviewQueryDto {
  @IsOptional()
  @IsIn(MODEL_OVERVIEW_RANGES)
  range?: ModelOverviewRange;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  connection?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  agent?: string;
}

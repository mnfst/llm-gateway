import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  AUTH_TYPES,
  MODEL_OVERVIEW_RANGES,
  type AuthType,
  type ModelOverviewRange,
} from 'manifest-shared';

/** The window of a model's usage, and the provider, connection or key it is narrowed to. */
export class ModelOverviewQueryDto {
  @IsOptional()
  @IsIn(MODEL_OVERVIEW_RANGES)
  range?: ModelOverviewRange;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  provider?: string;

  @IsOptional()
  @IsIn(AUTH_TYPES)
  auth_type?: AuthType;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  connection?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  agent?: string;
}

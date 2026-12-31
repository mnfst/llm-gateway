import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AUTH_TYPES,
  MODEL_FEATURES,
  MODEL_OUTPUTS,
  type AuthType,
  type ModelFeature,
  type ModelFilter,
  type ModelModality,
} from 'manifest-shared';

/** `?provider=a&provider=b` and `?provider=a` both become a list. */
const ToList = () =>
  Transform(({ value }: { value: unknown }) =>
    value === undefined || Array.isArray(value) ? value : [value],
  );

/** The query of the public catalogue: every parameter narrows the list, none is about an account. */
export class PublicModelsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @ToList()
  @IsArray()
  @IsString({ each: true })
  maker?: string[];

  @IsOptional()
  @ToList()
  @IsArray()
  @IsString({ each: true })
  provider?: string[];

  @IsOptional()
  @ToList()
  @IsArray()
  @IsIn(AUTH_TYPES, { each: true })
  auth_type?: AuthType[];

  @IsOptional()
  @ToList()
  @IsArray()
  @IsIn(MODEL_FEATURES, { each: true })
  feature?: ModelFeature[];

  @IsOptional()
  @ToList()
  @IsArray()
  @IsIn(MODEL_OUTPUTS, { each: true })
  output?: ModelModality[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  min_context?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  max_input_price?: number;
}

/** The query of `GET /api/v1/models`; every parameter narrows the list. */
export class ListModelsQueryDto extends PublicModelsQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ToList()
  @IsArray()
  @IsString({ each: true })
  connection?: string[];
}

export function toModelFilter(query: ListModelsQueryDto): ModelFilter {
  return {
    search: query.search,
    active: query.active,
    makers: query.maker,
    providers: query.provider,
    authTypes: query.auth_type,
    connections: query.connection,
    features: query.feature,
    outputs: query.output,
    minContext: query.min_context,
    maxInputPrice: query.max_input_price,
  };
}

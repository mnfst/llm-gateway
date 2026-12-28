import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  ROUTE_PLACES,
  type ModelReplacement,
  type ModelUsePlace,
  type ReplaceUndo,
  type RoutePlace,
  type RouteRole,
  type RuleRoutes,
} from 'manifest-shared';
import { AllowedModelDto } from './allowed-model.dto';

export class ModelUsesQueryDto {
  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  agent?: string;
}

class RouteDto extends AllowedModelDto {
  @IsOptional()
  @IsString()
  keyLabel?: string | null;
}

export class ModelReplacementDto implements ModelReplacement {
  @IsString()
  key!: string;

  @IsIn([...ROUTE_PLACES, 'named', 'redirect'])
  where!: ModelUsePlace;

  @IsString()
  where_name!: string;

  @IsIn(['primary', 'fallback'])
  role!: RouteRole;

  @IsInt()
  @Min(0)
  position!: number;

  @IsDefined()
  @ValidateNested()
  @Type(() => RouteDto)
  route!: RouteDto;

  /** `null` is said on purpose: nothing takes the place of the model. */
  @ValidateIf((body: ModelReplacementDto) => body.to !== null)
  @IsDefined()
  @ValidateNested()
  @Type(() => AllowedModelDto)
  to!: AllowedModelDto | null;
}

/** `replacements` names each place; `model` replaces it everywhere, or for some keys. */
export class ReplaceModelDto {
  @ValidateIf((body: ReplaceModelDto) => body.model === undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ModelReplacementDto)
  replacements?: ModelReplacementDto[];

  @IsOptional()
  @IsString()
  model?: string;

  /** Left out: the suggestion of each key. `null`: nothing takes its place. */
  @IsOptional()
  @IsString()
  with?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  agents?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  except?: string[];

  @IsOptional()
  @IsBoolean()
  dry_run?: boolean;
}

class RuleRoutesDto implements RuleRoutes {
  @IsOptional()
  @ValidateNested()
  @Type(() => RouteDto)
  override_route!: RouteDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => RouteDto)
  auto_assigned_route!: RouteDto | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RouteDto)
  fallback_routes!: RouteDto[] | null;
}

class RuleUndoDto {
  @IsString()
  key!: string;

  @IsIn(ROUTE_PLACES)
  where!: RoutePlace;

  @IsString()
  where_name!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => RuleRoutesDto)
  before!: RuleRoutesDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => RuleRoutesDto)
  after!: RuleRoutesDto;
}

class RedirectUndoDto {
  @IsString()
  key!: string;

  @IsString()
  from_provider!: string;

  @IsString()
  from_model!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => RouteDto)
  before!: RouteDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => RouteDto)
  after!: RouteDto | null;
}

export class ReplaceUndoDto implements ReplaceUndo {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RuleUndoDto)
  rules!: RuleUndoDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RedirectUndoDto)
  redirects!: RedirectUndoDto[];
}

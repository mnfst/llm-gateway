import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { AUTH_TYPES, type AuthType } from 'manifest-shared';

export class KeyLimitsQueryDto {
  /** `?agent=a&agent=b`; none reads every key. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value : [value]))
  @IsArray()
  @IsString({ each: true })
  agent?: string[];
}

export class AllowedModelDto {
  @IsString()
  provider!: string;

  @IsIn(AUTH_TYPES)
  authType!: AuthType;

  @IsString()
  model!: string;
}

/** `models` is the whole limit (`null` removes it); the other two only say what moves. */
export class KeyLimitsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  agents!: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllowedModelDto)
  models?: AllowedModelDto[] | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllowedModelDto)
  add?: AllowedModelDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllowedModelDto)
  remove?: AllowedModelDto[];
}

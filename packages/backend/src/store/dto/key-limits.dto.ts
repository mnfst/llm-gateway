import { Transform, Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { AllowedModelDto } from './allowed-model.dto';
import { ModelFixDto } from './model-fix.dto';

export class KeyLimitsQueryDto {
  /** `?agent=a&agent=b`; none reads every key. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value : [value]))
  @IsArray()
  @IsString({ each: true })
  agent?: string[];
}

export { AllowedModelDto };

/** `models` is the whole limit (`null` removes it); the other two only say what moves. */
export class KeyLimitsDto extends ModelFixDto {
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

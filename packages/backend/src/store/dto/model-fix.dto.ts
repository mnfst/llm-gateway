import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsOptional, IsString, ValidateNested } from 'class-validator';
import type { ModelFix } from 'manifest-shared';
import { ModelReplacementDto } from './model-replace.dto';

/** What a change of models does with the uses it leaves without their model. */
export class ModelFixDto implements ModelFix {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModelReplacementDto)
  replacements?: ModelReplacementDto[];

  /** A store id, or `null` for none. */
  @IsOptional()
  @IsString()
  replace_with?: string | null;

  @IsOptional()
  @IsBoolean()
  without_replacement?: boolean;
}

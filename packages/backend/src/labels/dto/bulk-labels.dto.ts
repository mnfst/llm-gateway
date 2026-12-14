import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { Labels } from 'manifest-shared';
import { IsLabels } from '../../common/validators/labels.validator';

/** POST /api/v1/agent-labels/bulk. `set` applies first, then `unset`. */
export class BulkLabelsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  agents!: string[];

  @IsOptional()
  @IsLabels()
  set?: Labels;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  unset?: string[];
}

import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { Labels } from 'manifest-shared';
import { IsLabelNames, IsLabels } from '../../common/validators/labels.validator';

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

  /** Each entry must be a valid label name (shared LABEL_NAME_PATTERN and LABEL_NAME_MAX_LENGTH). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsLabelNames()
  unset?: string[];
}

import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsString, MaxLength } from 'class-validator';
import type { Tags } from 'manifest-shared';
import { IsTagNames, IsTags, IsOptionalNotNull } from '../../common/validators/tags.validator';

/** POST /api/v1/agent-tags/bulk. `set` applies first, then `unset`. */
export class BulkTagsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  agents!: string[];

  @IsOptionalNotNull()
  @IsTags()
  set?: Tags;

  /** Each entry must be a valid tag name (shared TAG_NAME_PATTERN and TAG_NAME_MAX_LENGTH). */
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(20)
  @IsTagNames()
  unset?: string[];
}

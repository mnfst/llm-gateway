import {
  ArrayMaxSize,
  IsArray,
  IsString,
  IsNotEmpty,
  MinLength,
  MaxLength,
  Matches,
  IsOptional,
  IsIn,
} from 'class-validator';
import { AGENT_CATEGORIES, AGENT_PLATFORMS, MAX_TAGS_PER_KEY, type Tags } from 'manifest-shared';
import { IsTags, IsTagNames, IsOptionalNotNull } from '../validators/tags.validator';

export class RenameAgentDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[a-zA-Z0-9 _-]+$/, {
    message: 'Key name must contain only letters, numbers, spaces, dashes, and underscores',
  })
  name?: string;

  @IsOptional()
  @IsString()
  @IsIn([...AGENT_CATEGORIES])
  agent_category?: string;

  @IsOptional()
  @IsString()
  @IsIn([...AGENT_PLATFORMS])
  agent_platform?: string;

  /** Replaces the key's whole tag map. */
  @IsOptionalNotNull()
  @IsTags()
  tags?: Tags;

  /** Adds or changes these pairs and leaves the key's other tags as they are. */
  @IsOptionalNotNull()
  @IsTags()
  set_tags?: Tags;

  /** Removes these tag names from the key (after set_tags). */
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(MAX_TAGS_PER_KEY)
  @IsTagNames()
  unset_tags?: string[];
}

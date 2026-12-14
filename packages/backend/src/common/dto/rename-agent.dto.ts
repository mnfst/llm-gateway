import {
  IsString,
  IsNotEmpty,
  MinLength,
  MaxLength,
  Matches,
  IsOptional,
  IsIn,
} from 'class-validator';
import {
  AGENT_CATEGORIES,
  AGENT_PLATFORMS,
  type AllowedLabels,
  type Labels,
} from 'manifest-shared';
import { IsAllowedLabels, IsLabels } from '../validators/labels.validator';

export class RenameAgentDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[a-zA-Z0-9 _-]+$/, {
    message: 'Agent name must contain only letters, numbers, spaces, dashes, and underscores',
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

  /** Replaces the key's whole label map. */
  @IsOptional()
  @IsLabels()
  labels?: Labels;

  /** Replaces the key's restriction map (C5). Stored now, enforced by the proxy in S6. */
  @IsOptional()
  @IsAllowedLabels()
  allowed_labels?: AllowedLabels;
}

import {
  IsString,
  IsIn,
  IsNumber,
  Min,
  Max,
  IsOptional,
  IsBoolean,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { LIMIT_THRESHOLD_MESSAGES, MAX_LIMIT_THRESHOLD } from 'manifest-shared';

/** Validates a field whenever the body carries it, null included. */
const sent = (_dto: object, value: unknown): boolean => value !== undefined;

/**
 * A rule targets exactly one key (agent_name) or one tag pair (tag_name
 * with tag_value), C6. NotificationRulesService.createRule refuses both or
 * neither with a 400.
 *
 * The three target fields may be left out but not sent as null: a null
 * would read as a target to resolveRuleTarget, so it is refused here.
 */
export class CreateNotificationRuleDto {
  @ValidateIf(sent)
  @IsString()
  agent_name?: string;

  @ValidateIf(sent)
  @IsString()
  tag_name?: string;

  @ValidateIf(sent)
  @IsString()
  tag_value?: string;

  @IsIn(['tokens', 'cost'])
  metric_type!: 'tokens' | 'cost';

  @IsNumber()
  @Min(0.01)
  @Max(MAX_LIMIT_THRESHOLD, { message: LIMIT_THRESHOLD_MESSAGES.tooHigh })
  @Type(() => Number)
  threshold!: number;

  @IsIn(['hour', 'day', 'week', 'month'])
  period!: 'hour' | 'day' | 'week' | 'month';

  @IsOptional()
  @IsIn(['notify', 'block', 'both'])
  action?: 'notify' | 'block' | 'both';
}

/**
 * Every field may be left out but not sent as null: the columns are NOT NULL,
 * so a null is refused here with a 400 instead of failing in the database.
 */
export class UpdateNotificationRuleDto {
  @ValidateIf(sent)
  @IsIn(['tokens', 'cost'])
  metric_type?: 'tokens' | 'cost';

  @ValidateIf(sent)
  @IsNumber()
  @Min(0.01)
  @Max(MAX_LIMIT_THRESHOLD, { message: LIMIT_THRESHOLD_MESSAGES.tooHigh })
  @Type(() => Number)
  threshold?: number;

  @ValidateIf(sent)
  @IsIn(['hour', 'day', 'week', 'month'])
  period?: 'hour' | 'day' | 'week' | 'month';

  @ValidateIf(sent)
  // No @Type(() => Boolean): it turned the string "false" into true.
  @IsBoolean()
  is_active?: boolean;

  @ValidateIf(sent)
  @IsIn(['notify', 'block', 'both'])
  action?: 'notify' | 'block' | 'both';
}

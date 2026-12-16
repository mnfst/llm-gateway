import { IsString, IsIn, IsNumber, Min, IsOptional, IsBoolean, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';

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
  @Type(() => Number)
  threshold!: number;

  @IsIn(['hour', 'day', 'week', 'month'])
  period!: 'hour' | 'day' | 'week' | 'month';

  @IsOptional()
  @IsIn(['notify', 'block', 'both'])
  action?: 'notify' | 'block' | 'both';
}

export class UpdateNotificationRuleDto {
  @IsOptional()
  @IsIn(['tokens', 'cost'])
  metric_type?: 'tokens' | 'cost';

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  threshold?: number;

  @IsOptional()
  @IsIn(['hour', 'day', 'week', 'month'])
  period?: 'hour' | 'day' | 'week' | 'month';

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  is_active?: boolean;

  @IsOptional()
  @IsIn(['notify', 'block', 'both'])
  action?: 'notify' | 'block' | 'both';
}

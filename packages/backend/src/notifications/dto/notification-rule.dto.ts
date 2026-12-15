import { IsString, IsIn, IsNumber, Min, IsOptional, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * A rule targets exactly one key (agent_name) or one label pair (label_name
 * with label_value), C6. NotificationRulesService.createRule refuses both or
 * neither with a 400.
 */
export class CreateNotificationRuleDto {
  @IsOptional()
  @IsString()
  agent_name?: string;

  @IsOptional()
  @IsString()
  label_name?: string;

  @IsOptional()
  @IsString()
  label_value?: string;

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

import { IsOptional, IsString } from 'class-validator';

/**
 * Query of `GET /api/v1/agents`. It takes no tag or platform filter: declaring
 * the one parameter it reads makes the global pipe refuse any other (a filter
 * used to be ignored, and every key came back).
 */
export class AgentListQueryDto {
  /** `true` lists the reserved Playground key too; any other value does not. */
  @IsOptional()
  @IsString()
  includePlayground?: string;
}

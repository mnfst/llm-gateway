import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  MCP_SERVER_AUTH_TYPES,
  MCP_SERVER_NAME_MAX_LENGTH,
  MCP_SERVER_SLUG_MAX_LENGTH,
  MCP_TOOL_CALL_STATUSES,
  type McpServerAuthType,
  type McpToolCallStatus,
} from 'manifest-shared';

const trim = Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
/** Skips the other checks when the field is absent. An explicit null is refused. */
const IfPresent = () => ValidateIf((_, value) => value !== undefined);

class McpServerFieldsDto {
  @IfPresent()
  @IsString()
  @Matches(/^[a-z0-9-]+$/, { message: 'slug takes lowercase letters, digits and hyphens' })
  @MaxLength(MCP_SERVER_SLUG_MAX_LENGTH)
  slug?: string;

  @IfPresent()
  @IsIn(MCP_SERVER_AUTH_TYPES)
  auth_type?: McpServerAuthType;

  /** The bearer token, for `auth_type: bearer`. */
  @IfPresent()
  @IsString()
  @MaxLength(8192)
  token?: string;

  /** Header names and values, for `auth_type: headers`. Replaces the stored ones. */
  @IfPresent()
  @IsObject()
  headers?: Record<string, unknown>;
}

export class CreateMcpServerDto extends McpServerFieldsDto {
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(MCP_SERVER_NAME_MAX_LENGTH)
  name!: string;

  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  url!: string;
}

export class UpdateMcpServerDto extends McpServerFieldsDto {
  @IfPresent()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(MCP_SERVER_NAME_MAX_LENGTH)
  name?: string;

  @IfPresent()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  url?: string;
}

export class SetMcpAccessDto {
  @IfPresent()
  @IsBoolean()
  enabled?: boolean;

  /** Upstream names of the tools the key may call. Null means every tool. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  allowed_tools?: string[] | null;
}

export class McpToolCallsQueryDto {
  @IsOptional()
  @IsString()
  agent_name?: string;

  @IsOptional()
  @IsString()
  server_id?: string;

  @IsOptional()
  @IsIn(MCP_TOOL_CALL_STATUSES)
  status?: McpToolCallStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  cursor?: string;
}

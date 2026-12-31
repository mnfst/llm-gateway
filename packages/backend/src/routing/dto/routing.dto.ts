import type { AuthType } from 'manifest-shared';
import {
  IsString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  Matches,
  MaxLength,
  ArrayMinSize,
  ArrayNotEmpty,
  ValidateNested,
  IsBoolean,
  ValidateBy,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

import { AUTH_TYPES, RESPONSE_MODES, type ResponseMode } from 'manifest-shared';

/**
 * The shape of a provider id or alias. Whether the provider exists is checked
 * on connect (`ProviderService`), since the model catalog adds providers this
 * release does not know.
 */
const PROVIDER_ID = /^[a-z0-9][a-z0-9 ._-]{0,63}$/;

export const MAX_PROVIDER_KEY_LABEL_LENGTH = 50;

/** A custom provider's connection key: `custom:<custom_providers.id>`. */
const CUSTOM_PROVIDER_KEY = /^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class ModelRouteDto {
  @IsString()
  @IsNotEmpty()
  provider!: string;

  @IsIn(AUTH_TYPES)
  authType!: 'api_key' | 'subscription' | 'local';

  @IsString()
  @IsNotEmpty()
  model!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  keyLabel?: string;
}

export class AgentNameParamDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-zA-Z0-9_-]+$/, { message: 'Invalid agent name' })
  agentName!: string;
}

export class ProviderParamDto {
  @IsString()
  @IsNotEmpty()
  provider!: string;
}

export class ConnectProviderDto {
  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @ValidateBy({
    name: 'isConnectableProvider',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && (PROVIDER_ID.test(value) || CUSTOM_PROVIDER_KEY.test(value)),
      defaultMessage: () => 'provider must be a provider id, or custom:<id>',
    },
  })
  provider!: string;

  @IsOptional()
  @IsString()
  apiKey?: string;

  @IsOptional()
  @IsIn(AUTH_TYPES)
  authType?: AuthType;

  @IsOptional()
  @IsString()
  region?: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsString()
  base_url?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  label?: string;

  /**
   * A new connection is enabled only on the agent in the path. `true` enables
   * it on every agent of the tenant instead (the tenant-level connect).
   */
  @IsOptional()
  @IsBoolean()
  enableForAllAgents?: boolean;

  /** The models to use on the new connection, and no other. Every model when left out. */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  models?: string[];

  /** Ask the provider first, and save nothing when it refuses the key. */
  @IsOptional()
  @IsBoolean()
  verify?: boolean;
}

export class AgentProviderParamDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-zA-Z0-9_-]+$/, { message: 'Invalid agent name' })
  agentName!: string;

  @IsString()
  @IsNotEmpty()
  provider!: string;
}

export class AgentProviderKeyParamDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-zA-Z0-9_-]+$/, { message: 'Invalid agent name' })
  agentName!: string;

  @IsString()
  @IsNotEmpty()
  provider!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  label!: string;
}

export class ProviderKeyParamDto {
  @IsString()
  @IsNotEmpty()
  provider!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  label!: string;
}

export class RemoveProviderQueryDto {
  @IsOptional()
  @IsIn(AUTH_TYPES)
  authType?: 'api_key' | 'subscription';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  label?: string;
}

export class RenameProviderKeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  newLabel!: string;

  @IsOptional()
  @IsIn(AUTH_TYPES)
  authType?: 'api_key' | 'subscription';
}

export class ReorderProviderKeysDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  labels!: string[];

  @IsOptional()
  @IsIn(AUTH_TYPES)
  authType?: 'api_key' | 'subscription';
}

export class SetOverrideDto {
  @IsString()
  @IsNotEmpty()
  model!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  provider?: string;

  @IsOptional()
  @IsIn(AUTH_TYPES)
  authType?: 'api_key' | 'subscription' | 'local';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PROVIDER_KEY_LABEL_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  providerKeyLabel?: string;

  // Optional route field. When clients send this, it takes precedence over
  // the flat (model, provider, authType) above and is the unambiguous shape.
  // `route.keyLabel` carries the same data as `providerKeyLabel` above when
  // present.
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRouteDto)
  route?: ModelRouteDto;
}

export class CopilotPollDto {
  @IsString()
  @IsNotEmpty()
  deviceCode!: string;

  /** The connection being signed in to again. */
  @IsOptional()
  @IsString()
  label?: string;

  /** The models to use on the new connection, and no other. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  models?: string[];
}

export class SetFallbacksDto {
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  models!: string[];

  // Optional structured routes. When present, takes precedence over `models`
  // above and is what we persist to fallback_routes. Length must match
  // `models` so the dual-write stays consistent. Each entry's `keyLabel`
  // pins which provider key is used for that fallback.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => ModelRouteDto)
  routes?: ModelRouteDto[];
}

export class SetResponseModeDto {
  @IsOptional()
  @IsIn(RESPONSE_MODES)
  response_mode?: ResponseMode;

  @IsOptional()
  @IsIn(RESPONSE_MODES)
  responseMode?: ResponseMode;
}

export function responseModeFromDto(body: SetResponseModeDto): ResponseMode | undefined {
  return body.response_mode ?? body.responseMode;
}

export class UpdateAutofixDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateRecordingDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

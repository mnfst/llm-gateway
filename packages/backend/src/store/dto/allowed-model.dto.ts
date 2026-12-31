import { IsIn, IsString } from 'class-validator';
import { AUTH_TYPES, type AuthType } from 'manifest-shared';

/** A model as a key reaches it: who serves it, how it is paid, its id. */
export class AllowedModelDto {
  @IsString()
  provider!: string;

  @IsIn(AUTH_TYPES)
  authType!: AuthType;

  @IsString()
  model!: string;
}

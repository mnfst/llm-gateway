import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** `models` is the whole choice (`null` for every model); the other two only say what moves. */
export class ConnectionSelectionDto {
  @IsString()
  connection_id!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  models?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  activate?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  deactivate?: string[];
}

export class ConnectionModelsDto {
  /** `null` is said on purpose: a body that forgets the field is refused. */
  @ValidateIf((body: ConnectionModelsDto) => body.models !== null)
  @IsArray()
  @IsString({ each: true })
  models!: string[] | null;
}

export class ModelSelectionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ConnectionSelectionDto)
  changes!: ConnectionSelectionDto[];
}

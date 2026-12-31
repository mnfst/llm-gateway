import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ModelFixDto } from './model-fix.dto';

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

export class ConnectionModelsDto extends ModelFixDto {
  /** `null` is said on purpose: a body that forgets the field is refused. */
  @ValidateIf((body: ConnectionModelsDto) => body.models !== null)
  @IsArray()
  @IsString({ each: true })
  models!: string[] | null;
}

export class ModelSelectionsDto extends ModelFixDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ConnectionSelectionDto)
  changes!: ConnectionSelectionDto[];
}

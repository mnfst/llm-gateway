import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { LIST_VIEW_LABEL_MAX_LENGTH, MAX_LIST_VIEW_COLUMNS } from '../list-view-rules';

export class ListViewColumnDto {
  @IsString()
  @MaxLength(60)
  id!: string;

  /** The heading the column shows when it was renamed. */
  @IsOptional()
  @IsString()
  @MaxLength(LIST_VIEW_LABEL_MAX_LENGTH)
  label?: string;
}

/** PUT /api/v1/list-views/:list. The visible columns, in display order. */
export class SaveListViewDto {
  @IsArray()
  @ArrayMaxSize(MAX_LIST_VIEW_COLUMNS)
  @ValidateNested({ each: true })
  @Type(() => ListViewColumnDto)
  columns!: ListViewColumnDto[];
}

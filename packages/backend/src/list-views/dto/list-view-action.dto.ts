import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { LIST_VIEW_ACTIONS, LIST_VIEW_POSITIONS } from 'manifest-shared';

/** A column as a person names it: its id, a tag name or its heading. */
const COLUMN_REF_MAX_LENGTH = 60;

/** One change to the columns of a list (PATCH /api/v1/list-views/:list). */
export class ListViewActionDto {
  @IsIn(LIST_VIEW_ACTIONS)
  action!: (typeof LIST_VIEW_ACTIONS)[number];

  @IsString()
  @MinLength(1)
  @MaxLength(COLUMN_REF_MAX_LENGTH)
  column!: string;

  /** The new heading of a rename. Blank, or left out, restores the default one. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  /** A move: the column this one goes before. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(COLUMN_REF_MAX_LENGTH)
  before?: string;

  /** A move: the column this one goes after. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(COLUMN_REF_MAX_LENGTH)
  after?: string;

  /** A move to one end of the list. */
  @IsOptional()
  @IsIn(LIST_VIEW_POSITIONS)
  position?: (typeof LIST_VIEW_POSITIONS)[number];
}

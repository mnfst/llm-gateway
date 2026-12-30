import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PAGE_LAYOUT_ACTIONS, PAGE_LAYOUT_COLUMNS, PAGE_LAYOUT_POSITIONS } from 'manifest-shared';

/** A block as a person names it: its id or its name. */
const BLOCK_REF_MAX_LENGTH = 60;

/** One change to the layout of a page (PATCH /api/v1/page-layouts/:page). */
export class PageLayoutActionDto {
  @IsIn(PAGE_LAYOUT_ACTIONS)
  action!: (typeof PAGE_LAYOUT_ACTIONS)[number];

  @IsString()
  @MinLength(1)
  @MaxLength(BLOCK_REF_MAX_LENGTH)
  block!: string;

  /** A resize: the new width, in columns out of 12. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(PAGE_LAYOUT_COLUMNS)
  span?: number;

  /** A move: the block this one goes before. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(BLOCK_REF_MAX_LENGTH)
  before?: string;

  /** A move: the block this one goes after. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(BLOCK_REF_MAX_LENGTH)
  after?: string;

  /** A move to one end of the page. */
  @IsOptional()
  @IsIn(PAGE_LAYOUT_POSITIONS)
  position?: (typeof PAGE_LAYOUT_POSITIONS)[number];
}

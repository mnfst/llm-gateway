import { IsArray, IsOptional } from 'class-validator';

/**
 * A whole layout (PUT /api/v1/page-layouts/:page). Only the shape is checked
 * here; the service checks every block and width (`parsePageLayout`).
 */
export class PageLayoutReplaceDto {
  /** Every block in order: `{ id, span }`. */
  @IsArray()
  blocks!: unknown[];

  /** The ids of the blocks the page does not show. */
  @IsOptional()
  @IsArray()
  hidden?: unknown[];
}

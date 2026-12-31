import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  PAGE_LAYOUT_ACTIONS,
  PAGE_LAYOUT_COLUMNS,
  PAGE_LAYOUT_IDS,
  PAGE_LAYOUT_POSITIONS,
} from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

const PAGE = z
  .enum(PAGE_LAYOUT_IDS)
  .describe(
    'Which dashboard page: "overview" (the global Overview), "key_overview" (the Overview of a key; one layout for every key) or "model_overview" (the Usage tab of a model; one layout for every model).',
  );
const BLOCK_REF =
  'A block id from manifest_page_layout_get ("chart", "model_usage") or a block name ("Usage chart").';
const GRID =
  `A page is a grid of ${PAGE_LAYOUT_COLUMNS} columns. Its blocks flow in reading order, each as wide as its span, ` +
  'and wrap to the next line when the line is full. A block is as tall as its content.';

const UPDATE_SCHEMA = z.strictObject({
  page: PAGE,
  action: z
    .enum([...PAGE_LAYOUT_ACTIONS, 'reset'])
    .describe(
      'hide: remove a block from the page (it keeps its place and its width). show: bring a hidden block back. ' +
        'move: put a block elsewhere in the order. resize: change the width of a block. ' +
        'reset: back to the default layout, every block shown.',
    ),
  block: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(`The block to change. Required unless the action is "reset". ${BLOCK_REF}`),
  span: z
    .number()
    .int()
    .min(1)
    .max(PAGE_LAYOUT_COLUMNS)
    .optional()
    .describe(
      `resize: the width in columns out of ${PAGE_LAYOUT_COLUMNS} (12 is the full width, 6 is half). ` +
        'Every block has a narrowest width; a refused resize says which.',
    ),
  before: z.string().min(1).max(60).optional().describe('move: the block this one goes before.'),
  after: z.string().min(1).max(60).optional().describe('move: the block this one goes after.'),
  position: z
    .enum(PAGE_LAYOUT_POSITIONS)
    .optional()
    .describe('move: to one end of the page. A move takes one of before, after and position.'),
});

/**
 * The layout of the dashboard pages. Reads and writes go through the service
 * the dashboard and the `mnfst layout` commands use, so a block an AI client
 * hides is hidden in the dashboard.
 */
export function registerPageLayoutTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_page_layout_get',
    {
      title: 'Get the layout of a page',
      description:
        'The blocks a dashboard page shows, in order, each with its width (span), and the ones it can show and does not (hidden). ' +
        GRID,
      inputSchema: z.strictObject({ page: PAGE }),
      annotations: { readOnlyHint: true },
    },
    async ({ page }) => result(deps.pageLayouts.get(operator.tenantId, page)),
  );

  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;

  server.registerTool(
    'manifest_page_layout_update',
    {
      title: 'Change the layout of a page',
      description:
        'Hide, show, move or resize one block of a dashboard page, or reset the page. ' +
        'The change applies to the whole workspace and answers the new layout. ' +
        GRID,
      inputSchema: UPDATE_SCHEMA,
      annotations: { idempotentHint: true },
    },
    async ({ page, action, block, ...rest }) =>
      result(
        (async () => {
          if (action === 'reset') return deps.pageLayouts.reset(operator.tenantId, page);
          if (!block) throw new Error(`The "${action}" action needs a block.`);
          return deps.pageLayouts.apply(operator.tenantId, page, { action, block, ...rest });
        })(),
      ),
  );
}

import { OPENCODE_GO_BUDGET_5H_USD, OpencodeGoCatalogService } from './opencode-go-catalog.service';

const BT = String.fromCharCode(96);
const OAI = BT + 'https://opencode.ai/zen/go/v1/chat/completions' + BT;
const ANT = BT + 'https://opencode.ai/zen/go/v1/messages' + BT;
const OAI_SDK = BT + '@ai-sdk/openai-compatible' + BT;
const ANT_SDK = BT + '@ai-sdk/anthropic' + BT;

const ENDPOINTS_TABLE = [
  '## Endpoints',
  '',
  '| Model        | Model ID     | Endpoint                                         | AI SDK Package              |',
  '| ------------ | ------------ | ------------------------------------------------ | --------------------------- |',
  `| GLM-5.1      | glm-5.1      | ${OAI} | ${OAI_SDK} |`,
  `| GLM-5        | glm-5        | ${OAI} | ${OAI_SDK} |`,
  `| Kimi K2.5    | kimi-k2.5    | ${OAI} | ${OAI_SDK} |`,
  `| Qwen3.7 Max  | qwen3.7-max  | ${ANT} | ${ANT_SDK} |`,
  '',
].join('\n');

describe('OpencodeGoCatalogService — malformed MDX edge cases', () => {
  let service: OpencodeGoCatalogService;

  beforeEach(() => {
    service = new OpencodeGoCatalogService();
  });

  describe('partially malformed MDX (one table broken)', () => {
    it('matches the subset that aligns and leaves the rest null when Endpoints/Limits partially overlap', () => {
      // Half the endpoints match Usage Limits rows, half don't.
      const partial = [
        '## Usage limits',
        '',
        '| Model     | requests per 5 hour | requests per week | requests per month |',
        '| --------- | ------------------- | ----------------- | ------------------ |',
        '| GLM-5.1   | 880                 | 2,150             | 4,300              |',
        '| Totally Different Name | 1,150     | 2,880             | 5,750              |',
        ENDPOINTS_TABLE,
      ].join('\n');

      const entries = service.parse(partial);
      const cost = Object.fromEntries(entries.map((e) => [e.id, e.costPerRequestUsd]));

      // Only GLM-5.1 matched cross-table.
      expect(cost['glm-5.1']).toBeCloseTo(OPENCODE_GO_BUDGET_5H_USD / 880, 12);
      // Rest of the endpoint models got null, not NaN or crash.
      expect(cost['glm-5']).toBeNull();
      expect(cost['kimi-k2.5']).toBeNull();
      expect(cost['qwen3.7-max']).toBeNull();
    });
  });
});

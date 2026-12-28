import { ModelRefusedError, type ModelRefusal } from '../routing-core/model-access';

type JsonObject = Record<string, unknown>;
type Refusal = (model: string) => Promise<ModelRefusal | null>;

/** Where a provider reads backup models: OpenRouter's `models`, Anthropic's `fallbacks`. */
const BACKUP_FIELDS = ['models', 'fallbacks'] as const;
/** Where it reads helpers that can run on a model of their own. */
const HELPER_FIELDS = ['tools', 'plugins'] as const;
const HELPER_MODEL_FIELDS = ['model', 'models', 'analysis_models'] as const;

const isObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

/** The models a tool or a plugin runs on. A function tool has none: its `parameters` is a schema. */
function helperModels(helper: unknown): string[] {
  if (!isObject(helper)) return [];
  return [helper, helper.parameters]
    .filter(isObject)
    .flatMap((holder) => HELPER_MODEL_FIELDS.flatMap((field) => asList(holder[field])))
    .filter((model): model is string => typeof model === 'string');
}

/**
 * The body without the models that are turned off, for the ones it names beside
 * its own `model`: a provider that receives them would run them itself. A
 * refused backup is left out, as a refused fallback is. A tool cannot run on
 * another model than its own, so a refused one refuses the request.
 */
export async function withoutRefusedModels(
  body: JsonObject,
  refusal: Refusal,
): Promise<JsonObject> {
  for (const model of HELPER_FIELDS.flatMap((field) => asList(body[field])).flatMap(helperModels)) {
    const by = await refusal(model);
    if (by) throw new ModelRefusedError({ model, by });
  }
  let allowed = body;
  for (const field of BACKUP_FIELDS) {
    const backups = body[field];
    if (!Array.isArray(backups)) continue;
    const kept: unknown[] = [];
    for (const backup of backups) {
      const model = isObject(backup) ? backup.model : backup;
      if (typeof model !== 'string' || !(await refusal(model))) kept.push(backup);
    }
    if (kept.length === backups.length) continue;
    allowed = { ...allowed, [field]: kept };
    if (kept.length === 0) delete allowed[field];
  }
  return allowed;
}

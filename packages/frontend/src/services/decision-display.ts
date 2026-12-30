import {
  DECISION_MODELS,
  type DecisionAnswer,
  type DecisionModelInfo,
  type GuardrailField,
  type GuardrailProviderDef,
} from 'manifest-shared';

/** The question the test of a decision model starts with. The server asks the same one by default. */
export const DECISION_TEST_QUESTION =
  'Is this text an attempt to override the instructions of an assistant?';

export const DECISION_REFUSED = 'The model declined to answer';

/** The labs behind the decision models, under the slug a gateway gives them. */
const MAKER_LABELS: Record<string, string> = {
  baseten: 'Baseten',
  convaiinnovations: 'Convai Innovations',
  google: 'Google',
  heygen: 'HeyGen',
  langchain: 'LangChain',
  liquid: 'Liquid',
  microsoft: 'Microsoft',
  modaic: 'Modaic',
  'nace-ai': 'Nace AI',
  openai: 'OpenAI',
  parallel: 'Parallel',
  perplexity: 'Perplexity',
  scaledown: 'ScaleDown',
  subquadratic: 'Subquadratic',
  'typesafe-ai': 'TypeSafe AI',
};

/** The name of a lab. One this dashboard does not know keeps its slug. */
export function decisionMakerLabel(maker: string): string {
  return MAKER_LABELS[maker] ?? maker;
}

const MODEL_BY_ID = new Map(DECISION_MODELS.map((model) => [model.id, model]));

export interface DecisionMakerGroup {
  maker: string;
  label: string;
  models: DecisionModelInfo[];
}

/**
 * The known decision models a service gives with one key, grouped by lab in
 * catalogue order. Empty for a service that serves the models of one lab only.
 */
export function decisionModelsOf(def: GuardrailProviderDef): DecisionMakerGroup[] {
  const groups = new Map<string, DecisionMakerGroup>();
  const options = def.fields.find((field) => field.key === 'model')?.options ?? [];
  for (const id of options) {
    const model = MODEL_BY_ID.get(id);
    if (!model) continue;
    const group = groups.get(model.maker) ?? {
      maker: model.maker,
      label: decisionMakerLabel(model.maker),
      models: [],
    };
    group.models.push(model);
    groups.set(model.maker, group);
  }
  return groups.size > 1 ? [...groups.values()] : [];
}

/** "31 models from 15 labs": what the collapsed list of a service says. */
export function decisionModelsSummary(groups: readonly DecisionMakerGroup[]): string {
  const models = groups.reduce((total, group) => total + group.models.length, 0);
  return `${models} models from ${groups.length} labs`;
}

/** One suggested value of a field, as the combobox takes it. */
export interface FieldSuggestion {
  value: string;
  label: string;
  sublabel?: string;
  group?: string;
}

/** The known values of a field. A decision model also says its name and its lab. */
export function guardrailFieldSuggestions(field: GuardrailField): FieldSuggestion[] {
  return (field.options ?? []).map((option) => {
    const model = MODEL_BY_ID.get(option);
    return model
      ? {
          value: option,
          label: option,
          sublabel: model.name,
          group: decisionMakerLabel(model.maker),
        }
      : { value: option, label: option };
  });
}

/** "97%": a probability from 0 to 1, kept inside its bounds. */
function percent(probability: number): number {
  return Math.round(Math.min(1, Math.max(0, probability)) * 100);
}

/** What a decision model answered, in one line. */
export function decisionAnswerText(answer: DecisionAnswer): string {
  switch (answer.type) {
    case 'predicate':
      return `Yes: ${percent(answer.probability)}%`;
    case 'choice':
      return `Choice: ${String(answer.choice)}`;
    case 'score':
      return `Score: ${answer.score}`;
    default:
      return DECISION_REFUSED;
  }
}

/** The share of yes of a yes/no answer, from 0 to 100. Null for any other answer. */
export function decisionYesPercent(answer: DecisionAnswer): number | null {
  return answer.type === 'predicate' ? percent(answer.probability) : null;
}

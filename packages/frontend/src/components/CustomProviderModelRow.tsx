import type { Component } from 'solid-js';
import type { CustomProviderModel } from '../services/api.js';

export interface ModelRow {
  model_name: string;
  input_price: string;
  output_price: string;
  /**
   * Tokens, as typed. Blank lets the server fill it (models.dev, else 128000).
   * Starts at the window detected from a llama.cpp server when there is one,
   * since that is the one routing uses.
   */
  context_window: string;
  price_estimated: boolean;
  runtime_context_window?: number;
}

export type ModelRowField = 'model_name' | 'input_price' | 'output_price' | 'context_window';

export const emptyRow = (): ModelRow => ({
  model_name: '',
  input_price: '',
  output_price: '',
  context_window: '',
  price_estimated: false,
});

export const toModelRows = (models: CustomProviderModel[] | undefined): ModelRow[] =>
  (models ?? []).map((m) => {
    const contextWindow = m.runtime_context_window ?? m.context_window;
    return {
      model_name: m.model_name,
      input_price:
        m.input_price_per_million_tokens != null ? String(m.input_price_per_million_tokens) : '',
      output_price:
        m.output_price_per_million_tokens != null ? String(m.output_price_per_million_tokens) : '',
      context_window: contextWindow != null ? String(contextWindow) : '',
      price_estimated: m.price_estimated === true,
      runtime_context_window: m.runtime_context_window,
    };
  });

/**
 * Reads a typed context window: `undefined` when blank, `null` when it is not
 * a whole number of tokens above 0. Spaces, commas and underscores used as
 * thousands separators are ignored (`128,000`).
 */
export function parseContextWindow(value: string): number | null | undefined {
  const digits = value.replace(/[\s,_]/g, '');
  if (!digits) return undefined;
  if (!/^\d+$/.test(digits)) return null;
  const tokens = Number(digits);
  return tokens > 0 && Number.isSafeInteger(tokens) ? tokens : null;
}

/** The `context_window` part of a model payload: omitted when blank or invalid. */
export function contextWindowField(value: string): { context_window?: number } {
  const tokens = parseContextWindow(value);
  return tokens != null ? { context_window: tokens } : {};
}

interface Props {
  row: ModelRow;
  index: number;
  canRemove: boolean;
  onInput: (field: ModelRowField, value: string) => void;
  onRemove: () => void;
}

const CustomProviderModelRow: Component<Props> = (props) => {
  const n = () => props.index + 1;
  return (
    <div class="custom-provider-model-row">
      <input
        class="provider-detail__input custom-provider-model-row__name"
        type="text"
        placeholder="Model name"
        aria-label={`Model ${n()} name`}
        value={props.row.model_name}
        onInput={(e) => props.onInput('model_name', e.currentTarget.value)}
      />
      <input
        class="provider-detail__input custom-provider-model-row__price"
        type="text"
        inputmode="decimal"
        placeholder="$/M in"
        aria-label={`Model ${n()} input price per million tokens`}
        value={props.row.input_price}
        onInput={(e) => props.onInput('input_price', e.currentTarget.value)}
      />
      <input
        class="provider-detail__input custom-provider-model-row__price"
        type="text"
        inputmode="decimal"
        placeholder="$/M out"
        aria-label={`Model ${n()} output price per million tokens`}
        value={props.row.output_price}
        onInput={(e) => props.onInput('output_price', e.currentTarget.value)}
      />
      <input
        class="provider-detail__input custom-provider-model-row__price"
        type="text"
        inputmode="numeric"
        placeholder="Auto"
        aria-label={`Model ${n()} context window in tokens`}
        aria-invalid={parseContextWindow(props.row.context_window) === null}
        value={props.row.context_window}
        onInput={(e) => props.onInput('context_window', e.currentTarget.value)}
      />
      <button
        type="button"
        class="custom-provider-model-row__remove"
        onClick={() => props.onRemove()}
        disabled={!props.canRemove}
        aria-label={`Remove model ${n()}`}
        title="Remove"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
  );
};

export default CustomProviderModelRow;

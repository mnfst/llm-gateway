import { For, Show, type Component } from 'solid-js';
import { GUARDRAIL_HOSTING_LABELS, type GuardrailProviderDef } from 'manifest-shared';
import { GUARDRAIL_STEP_ACTIONS } from '../../services/guardrail-display.js';
import GuardrailMark from './GuardrailMark.jsx';

interface GuardrailCatalogCardProps {
  def: GuardrailProviderDef;
  /** How many connections of this guardrail the account has. */
  connected: number;
  onConnect: (def: GuardrailProviderDef) => void;
}

/** One guardrail of the market: what it is, what it looks for, and the button that connects it. */
const GuardrailCatalogCard: Component<GuardrailCatalogCardProps> = (props) => (
  <li class="panel guardrail-card">
    <div class="guardrail-card__head">
      <GuardrailMark provider={props.def.id} />
      <div class="guardrail-card__identity">
        <h3 class="guardrail-card__name">{props.def.name}</h3>
        <span class="guardrail-card__vendor">{props.def.vendor}</span>
      </div>
      <span class="guardrail-badge">{GUARDRAIL_HOSTING_LABELS[props.def.hosting]}</span>
    </div>
    <p class="guardrail-card__tagline">{props.def.tagline}</p>
    <ul class="guardrail-chips" aria-label="What it looks for">
      <For each={props.def.detects}>{(label) => <li class="guardrail-chip">{label}</li>}</For>
    </ul>
    <p class="guardrail-card__action">{GUARDRAIL_STEP_ACTIONS[props.def.returns]}</p>
    <div class="guardrail-card__foot">
      <a
        class="guardrail-card__docs"
        href={props.def.docsUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${props.def.name} docs (opens in a new tab)`}
      >
        Docs
      </a>
      <Show when={props.connected > 0}>
        <span class="guardrail-card__connected">{props.connected} connected</span>
      </Show>
      <button
        type="button"
        class="btn btn--outline btn--sm"
        aria-label={`Connect ${props.def.name}`}
        onClick={() => props.onConnect(props.def)}
      >
        Connect
      </button>
    </div>
  </li>
);

export default GuardrailCatalogCard;

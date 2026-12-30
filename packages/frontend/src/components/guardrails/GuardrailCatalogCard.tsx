import { For, Show, type Component } from 'solid-js';
import { GUARDRAIL_HOSTING_LABELS, type GuardrailProviderDef } from 'manifest-shared';
import { decisionModelsOf } from '../../services/decision-display.js';
import { guardrailOtherCategories } from '../../services/guardrail-display.js';
import { DotIcon } from '../icons.jsx';
import DecisionModelList from './DecisionModelList.jsx';
import GuardrailMark from './GuardrailMark.jsx';
import '../../styles/tags.css';

interface GuardrailCatalogCardProps {
  def: GuardrailProviderDef;
  /** How many connections of this service the account has. */
  connected: number;
  onConnect: (def: GuardrailProviderDef) => void;
}

/** Logo, name and vendor of the service, and where it runs. */
const CardHead: Component<{ def: GuardrailProviderDef }> = (props) => (
  <div class="guardrail-card__head">
    <GuardrailMark provider={props.def.id} size={24} />
    <div class="guardrail-card__identity">
      <h3 class="guardrail-card__name">{props.def.name}</h3>
      <span class="guardrail-card__vendor">{props.def.vendor}</span>
    </div>
    <span class="status-badge status-badge--neutral guardrail-card__hosting">
      {GUARDRAIL_HOSTING_LABELS[props.def.hosting]}
    </span>
  </div>
);

/** The connections the account has, the docs of the service, and the button that connects it. */
const CardFoot: Component<GuardrailCatalogCardProps> = (props) => (
  <div class="guardrail-card__foot">
    <Show when={props.connected > 0}>
      <span class="guardrail-card__connected">
        <DotIcon size={8} />
        {props.connected} connected
      </span>
    </Show>
    <a
      class="guardrail-card__docs"
      href={props.def.docsUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${props.def.name} docs (opens in a new tab)`}
    >
      Docs
    </a>
    <button
      type="button"
      class="btn btn--outline btn--sm"
      aria-label={`Connect ${props.def.name}`}
      onClick={() => props.onConnect(props.def)}
    >
      Connect
    </button>
  </div>
);

/**
 * One service of the market, drawn like a provider of the provider pages: its
 * logo and name, what it is for, and the button that connects it.
 */
const GuardrailCatalogCard: Component<GuardrailCatalogCardProps> = (props) => {
  const others = () => guardrailOtherCategories(props.def);
  const models = () => decisionModelsOf(props.def);

  return (
    <li class="panel guardrail-card">
      <CardHead def={props.def} />
      <p class="guardrail-card__tagline">{props.def.tagline}</p>
      <ul
        class="tag-chips"
        aria-label={props.def.returns === 'decision' ? 'What it answers' : 'What it looks for'}
      >
        <For each={props.def.detects}>{(label) => <li class="tag-chip">{label}</li>}</For>
      </ul>
      <Show when={others().length > 0}>
        <div class="guardrail-card__also">
          <span>Also for</span>
          <ul aria-label="Also for">
            <For each={others()}>{(label) => <li class="guardrail-tag">{label}</li>}</For>
          </ul>
        </div>
      </Show>
      <Show when={models().length > 0}>
        <DecisionModelList groups={models()} />
      </Show>
      <CardFoot {...props} />
    </li>
  );
};

export default GuardrailCatalogCard;

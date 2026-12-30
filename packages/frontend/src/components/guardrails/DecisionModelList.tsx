import { For, type Component } from 'solid-js';
import { decisionModelsSummary, type DecisionMakerGroup } from '../../services/decision-display.js';

/**
 * The decision models one key of a service gives, by lab. Closed until asked
 * for: the card says how many there are, the list names them.
 */
const DecisionModelList: Component<{ groups: DecisionMakerGroup[] }> = (props) => (
  <details class="guardrail-models">
    <summary class="guardrail-models__summary">{decisionModelsSummary(props.groups)}</summary>
    <dl class="guardrail-models__list">
      <For each={props.groups}>
        {(group) => (
          <div class="guardrail-models__lab">
            <dt>{group.label}</dt>
            <dd>{group.models.map((model) => model.name).join(', ')}</dd>
          </div>
        )}
      </For>
    </dl>
  </details>
);

export default DecisionModelList;

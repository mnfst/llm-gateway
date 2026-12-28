import { For, Show, type Component } from 'solid-js';
import type { ModelUse } from 'manifest-shared';
import { keyIcon } from '../../services/key-icon.js';
import { lostText, type ModelImpact } from '../../services/model-impact.js';
import UseRow from './UseRow.jsx';

/** The keys of the account by name, with what the page calls them. */
const namesOf = (impact: ModelImpact) =>
  new Map((impact.after()?.keys ?? []).map((key) => [key.name, key.display_name]));

/** "⚠ hermes uses 1": who loses a model with the draft. Nothing when nobody does. */
export const ImpactWarning: Component<{ impact: ModelImpact }> = (props) => (
  <Show when={props.impact.lost().length > 0}>
    <span class="choose-models__warning">
      ⚠ {lostText(props.impact.lost(), namesOf(props.impact))}
    </span>
  </Show>
);

/** The uses a draft leaves without their model, each with what takes its place. */
const FixIssues: Component<{ impact: ModelImpact }> = (props) => {
  const groups = () => {
    const byKey = new Map<string, ModelUse[]>();
    for (const use of props.impact.lost()) byKey.set(use.key, [...(byKey.get(use.key) ?? []), use]);
    const keys = props.impact.after()?.keys ?? [];
    return [...byKey].map(([name, uses]) => ({
      key: keys.find((key) => key.name === name),
      name,
      uses,
    }));
  };
  return (
    <div class="replace-model">
      <p class="choose-models__later">
        This change takes these models away from keys that route to them. Choose what takes their
        place, or No replacement. Nothing changes before Save.
      </p>
      <ul class="used-by__list">
        <For each={groups()}>
          {(group) => (
            <li class="replace-model__key">
              <div class="replace-model__key-head">
                <img
                  src={keyIcon(group.key?.platform ?? null, null)}
                  alt=""
                  width="20"
                  height="20"
                />
                <strong>{group.key?.display_name ?? group.name}</strong>
              </div>
              <For each={group.uses}>
                {(use) => (
                  <>
                    <span class="replace-model__model">{use.name}</span>
                    <UseRow
                      use={use}
                      data={props.impact.after()!}
                      value={props.impact.value(use)}
                      onChange={(value) => props.impact.choose(use, value)}
                    />
                  </>
                )}
              </For>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
};

export default FixIssues;

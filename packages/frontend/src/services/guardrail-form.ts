import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import {
  guardrailSettingsProblems,
  type GuardrailConnection,
  type GuardrailProviderDef,
} from 'manifest-shared';
import { createGuardrail, updateGuardrail } from './api/guardrails.js';
import {
  guardrailFormSettings,
  guardrailNoun,
  guardrailSettingsPayload,
} from './guardrail-display.js';

/** What the form is about: a provider, and the connection being edited when there is one. */
export interface GuardrailFormTarget {
  def: GuardrailProviderDef;
  connection?: GuardrailConnection;
}

export interface GuardrailFormValues {
  name: string;
  settings: Record<string, string>;
  apiKey: string;
}

/** Keys of the problems that are not about a setting. No setting key can start with "@". */
export const GUARDRAIL_NAME_PROBLEM = '@name';
export const GUARDRAIL_API_KEY_PROBLEM = '@apiKey';

/** An edit keeps the key the server holds unless a new one is typed. */
export function keepsStoredKey(target: GuardrailFormTarget): boolean {
  return target.connection?.has_api_key === true;
}

/** Whether the form cannot be saved without a key. */
export function guardrailKeyRequired(target: GuardrailFormTarget): boolean {
  return target.def.apiKey === 'required' && !keepsStoredKey(target);
}

/** One message per field that stops the save. Empty when the form can be saved. */
export function guardrailFormProblems(
  target: GuardrailFormTarget,
  values: GuardrailFormValues,
): Record<string, string> {
  const problems = guardrailSettingsProblems(target.def.id, values.settings);
  if (values.name.trim() === '') problems[GUARDRAIL_NAME_PROBLEM] = 'Name is required';
  if (guardrailKeyRequired(target) && values.apiKey.trim() === '') {
    problems[GUARDRAIL_API_KEY_PROBLEM] = `${target.def.apiKeyLabel} is required`;
  }
  return problems;
}

/** Creates the connection, or saves the changes of the one being edited. */
export function sendGuardrailForm(target: GuardrailFormTarget, values: GuardrailFormValues) {
  const apiKey = values.apiKey.trim();
  const body = {
    name: values.name.trim(),
    settings: guardrailSettingsPayload(target.def, values.settings),
    // An empty key is not sent: on an edit the stored one is kept.
    ...(apiKey ? { api_key: apiKey } : {}),
  };
  return target.connection
    ? updateGuardrail(target.connection.id, body)
    : createGuardrail({ provider: target.def.id, ...body });
}

/** The state of the connection form: its values, its problems and the save. */
export function createGuardrailForm(
  target: GuardrailFormTarget,
  onSaved: (saved: GuardrailConnection) => void,
) {
  const [name, setName] = createSignal(target.connection?.name ?? target.def.name);
  const [settings, setSettings] = createStore(
    guardrailFormSettings(target.def, target.connection?.settings),
  );
  const [apiKey, setApiKey] = createSignal('');
  // Problems show once a save was tried, so the form does not open in red.
  const [tried, setTried] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [serverError, setServerError] = createSignal<string | null>(null);

  const values = (): GuardrailFormValues => ({ name: name(), settings, apiKey: apiKey() });
  const problems = () => guardrailFormProblems(target, values());

  const save = async () => {
    setTried(true);
    if (saving() || Object.keys(problems()).length > 0) return;
    setSaving(true);
    setServerError(null);
    try {
      onSaved(await sendGuardrailForm(target, values()));
    } catch (error) {
      setServerError(
        error instanceof Error
          ? error.message
          : `The ${guardrailNoun(target.def.id)} could not be saved`,
      );
      setSaving(false);
    }
  };

  return {
    name,
    setName,
    settings,
    setSetting: (key: string, value: string) => setSettings(key, value),
    apiKey,
    setApiKey,
    problemOf: (key: string) => (tried() ? problems()[key] : undefined),
    saving,
    serverError,
    save,
  };
}

export type GuardrailForm = ReturnType<typeof createGuardrailForm>;

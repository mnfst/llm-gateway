import { createSignal, type Component } from 'solid-js';
import {
  AGENT_PLATFORMS,
  PLATFORM_LABELS,
  categoryForPlatform,
  platformIcon,
  type AgentPlatform,
} from 'manifest-shared';
import Select from './Select.jsx';
import { updateAgent } from '../services/api.js';
import { setAgentPlatform } from '../services/agent-platform-store.js';
import { toast } from '../services/toast-store.js';
import '../styles/tags.css';

export const isPlatform = (value: string | null | undefined): value is AgentPlatform =>
  !!value && (AGENT_PLATFORMS as readonly string[]).includes(value);

/**
 * The key's platform, shown as a predefined tag: the name "platform" is fixed
 * and the value is a select. It reads like the tag rows under it, but it is
 * the key's own `agent_platform` field, not a tag. Picking a value saves it at
 * once; the agent instructions follow the saved platform.
 */
const PlatformTagRow: Component<{
  agentName: string;
  /** The key's saved platform, or null when it has none. */
  platform: string | null;
  disabled?: boolean;
  /** Called once a platform is saved on the key. */
  onSaved?: (platform: AgentPlatform) => void;
}> = (props) => {
  const [saving, setSaving] = createSignal(false);
  // The value on screen while its save is in flight.
  const [pending, setPending] = createSignal<AgentPlatform | null>(null);
  const saved = () => (isPlatform(props.platform) ? props.platform : null);
  const shown = () => pending() ?? saved();

  const save = async (value: string) => {
    if (!isPlatform(value) || value === saved()) return;
    setPending(value);
    setSaving(true);
    try {
      const category = categoryForPlatform(value);
      await updateAgent(props.agentName, {
        agent_platform: value,
        ...(category ? { agent_category: category } : {}),
      });
      setAgentPlatform(value, category);
      toast.success(`${PLATFORM_LABELS[value]} saved as this key's platform`);
      props.onSaved?.(value);
    } catch {
      // error toast already shown by fetchMutate: the row shows the saved platform again.
    } finally {
      setPending(null);
      setSaving(false);
    }
  };

  const options = () => [
    // A key keeps a platform once it has one: "none" is offered only before.
    ...(saved() ? [] : [{ label: 'Pick a platform', value: '' }]),
    ...AGENT_PLATFORMS.map((platform) => {
      const icon = platformIcon(platform, categoryForPlatform(platform));
      return {
        label: PLATFORM_LABELS[platform],
        value: platform,
        icon: icon ? (
          <img src={icon} alt="" width="14" height="14" class="platform-icon" />
        ) : undefined,
      };
    }),
  ];

  return (
    <div class="tag-editor platform-tag-row">
      <div class="tag-editor__row">
        <div class="tag-editor__field">
          <input
            class="header-combo__input platform-tag-row__name"
            type="text"
            value="platform"
            readOnly
            tabIndex={-1}
            aria-label="Tag name (fixed)"
          />
        </div>
        <div class="tag-editor__field platform-tag-row__value">
          <Select
            value={shown() ?? ''}
            onChange={(value) => void save(value)}
            options={options()}
            label="Platform"
            disabled={saving() || props.disabled}
            portal
          />
        </div>
        {/* Same width as a tag row's remove button: the two columns line up. */}
        <span class="platform-tag-row__spacer" aria-hidden="true" />
      </div>
    </div>
  );
};

export default PlatformTagRow;

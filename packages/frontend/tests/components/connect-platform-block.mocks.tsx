import { vi } from 'vitest';
import { fireEvent, screen } from '@solidjs/testing-library';
import { AGENT_PLATFORMS, PLATFORM_LABELS } from 'manifest-shared';

/** Shared mocks of the ConnectPlatformBlock tests (see the vi.mock calls in each file). */
export const mockGetAgentKey = vi.fn();
export const mockUpdateAgent = vi.fn();
export const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
export const mockSetAgentPlatform = vi.fn();
export const writeText = vi.fn();
vi.stubGlobal('navigator', { clipboard: { writeText } });

export const apiMock = () => ({
  getAgentKey: (...args: unknown[]) => mockGetAgentKey(...args),
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
});
export const toastMock = () => ({ toast: mockToast });
export const platformStoreMock = () => ({
  setAgentPlatform: (...args: unknown[]) => mockSetAgentPlatform(...args),
});
export const copyButtonMock = () => ({
  default: (props: { text: string; label?: string }) => (
    <button data-testid="copy" data-text={props.text} data-label={props.label ?? ''} />
  ),
});
/** Open the by-hand steps: they sit behind the small "Set up manually" link. */
export const openManual = () => fireEvent.click(screen.getByText('Set up manually'));
export const stepsMock = () => ({
  default: (props: Record<string, unknown>) => (
    <div
      data-testid="platform-steps"
      data-platform={(props.platform as string | null) ?? ''}
      data-key={(props.apiKey as string | null) ?? ''}
      data-prefix={(props.keyPrefix as string | null) ?? ''}
      data-base-url={props.baseUrl as string}
      data-hide={String(!!props.hideFullKey)}
      data-agent={props.agentName as string}
    />
  ),
});

export function resetMocks(): void {
  vi.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  mockUpdateAgent.mockResolvedValue({});
  mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_read_s', apiKey: 'mnfst_read_secret' });
}

export const BASE = `${window.location.origin}/v1`;
// The platform picker is the app's custom Select: a trigger button and a listbox.
export const trigger = () =>
  screen.getByRole('button', { name: 'Platform (optional)' }) as HTMLButtonElement;
const valueOfLabel = (label: string): string =>
  AGENT_PLATFORMS.find((p) => PLATFORM_LABELS[p] === label) ?? '';
const openOptions = () => {
  fireEvent.click(trigger());
  const options = screen.getAllByRole('option').map((o) => ({
    value: valueOfLabel(o.textContent!.trim()),
    textContent: o.textContent!.trim(),
  }));
  fireEvent.click(trigger());
  return options;
};
export const select = () => ({
  get value() {
    return valueOfLabel(trigger().textContent!.trim());
  },
  get disabled() {
    return trigger().disabled;
  },
  get options() {
    return openOptions();
  },
});
export const pick = (value: string) => {
  fireEvent.click(trigger());
  const label = value
    ? (PLATFORM_LABELS[value as keyof typeof PLATFORM_LABELS] ?? value)
    : 'Pick a platform';
  fireEvent.click(screen.getByRole('option', { name: label }));
};

import { vi } from 'vitest';
import { fireEvent, screen } from '@solidjs/testing-library';

/** Shared mocks of the ConnectPlatformBlock tests (see the vi.mock calls in each file). */
export const mockGetAgentKey = vi.fn();
export const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
export const writeText = vi.fn();
vi.stubGlobal('navigator', { clipboard: { writeText } });

export const apiMock = () => ({
  getAgentKey: (...args: unknown[]) => mockGetAgentKey(...args),
});
export const toastMock = () => ({ toast: mockToast });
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
  mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_read_s', apiKey: 'mnfst_read_secret' });
}

export const BASE = `${window.location.origin}/v1`;

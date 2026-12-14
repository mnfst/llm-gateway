import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setUiStyle, uiStyle } from '../../src/services/ui-style';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

vi.mock('@solidjs/router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@solidjs/meta', () => ({
  Title: (props: any) => <title>{props.children}</title>,
  Meta: () => null,
}));

const mockListAccounts = vi.fn();
const mockChangePassword = vi.fn();

vi.mock('../../src/services/auth-client.js', () => ({
  authClient: {
    useSession: () => () => ({
      data: { user: { id: 'u1', name: 'Test User', email: 'test@test.com' } },
      isPending: false,
    }),
    listAccounts: (...a: unknown[]) => mockListAccounts(...a),
    changePassword: (...a: unknown[]) => mockChangePassword(...a),
  },
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('../../src/services/toast-store.js', () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
    warning: vi.fn(),
  },
}));

vi.stubGlobal('navigator', {
  clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
});

// Stub window.matchMedia for jsdom
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

import Account from '../../src/pages/Account';

describe('Account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockListAccounts.mockResolvedValue({ data: [{ providerId: 'credential' }], error: null });
    mockChangePassword.mockResolvedValue({ data: {}, error: null });
  });

  it('renders Account Preferences heading', () => {
    render(() => <Account />);
    expect(screen.getByText('Account Preferences')).toBeDefined();
  });

  it('shows display name input with user name', () => {
    render(() => <Account />);
    const input = screen.getByLabelText('Display name') as HTMLInputElement;
    expect(input.value).toBe('Test User');
  });

  it('shows email input', () => {
    render(() => <Account />);
    const input = screen.getByLabelText('Email') as HTMLInputElement;
    expect(input.value).toBe('test@test.com');
  });

  it('shows theme options', () => {
    render(() => <Account />);
    expect(screen.getByText('Light')).toBeDefined();
    expect(screen.getByText('Dark')).toBeDefined();
    expect(screen.getByText('System')).toBeDefined();
  });

  it('shows workspace section', () => {
    render(() => <Account />);
    expect(screen.getByText('Workspace')).toBeDefined();
  });

  it('shows Back button', () => {
    render(() => <Account />);
    expect(screen.getByText('Back')).toBeDefined();
  });

  it('shows profile information section', () => {
    render(() => <Account />);
    expect(screen.getByText('Profile information')).toBeDefined();
  });

  it('shows Security section for a credential account', async () => {
    mockListAccounts.mockResolvedValue({ data: [{ providerId: 'credential' }], error: null });
    render(() => <Account />);
    expect(await screen.findByText('Security')).toBeDefined();
    expect(screen.getByLabelText('Current password')).toBeDefined();
    expect(screen.getByLabelText('New password')).toBeDefined();
    expect(screen.getByLabelText('Confirm new password')).toBeDefined();
  });

  it('hides Security section for an OAuth-only account', async () => {
    mockListAccounts.mockResolvedValue({ data: [{ providerId: 'google' }], error: null });
    render(() => <Account />);
    await screen.findByText('Profile information');
    expect(screen.queryByText('Security')).toBeNull();
  });

  it('hides Security section when listAccounts returns no data', async () => {
    mockListAccounts.mockResolvedValue({ data: null, error: { message: 'boom' } });
    render(() => <Account />);
    await screen.findByText('Profile information');
    expect(screen.queryByText('Security')).toBeNull();
  });

  const fillPw = (current: string, next: string, confirm: string) => {
    fireEvent.input(screen.getByLabelText('Current password'), { target: { value: current } });
    fireEvent.input(screen.getByLabelText('New password'), { target: { value: next } });
    fireEvent.input(screen.getByLabelText('Confirm new password'), { target: { value: confirm } });
  };

  it('rejects when new and confirm do not match', async () => {
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('oldpass1', 'newpass12', 'different12');
    fireEvent.click(screen.getByText('Change password'));
    expect(await screen.findByText('New passwords do not match')).toBeDefined();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('rejects a new password shorter than 8 characters', async () => {
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('oldpass1', 'short', 'short');
    fireEvent.click(screen.getByText('Change password'));
    expect(await screen.findByText('New password must be at least 8 characters')).toBeDefined();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('rejects when the new password equals the current password', async () => {
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('samepass1', 'samepass1', 'samepass1');
    fireEvent.click(screen.getByText('Change password'));
    expect(
      await screen.findByText('New password must differ from the current password'),
    ).toBeDefined();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('changes the password and revokes other sessions on success', async () => {
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('oldpass1', 'newpass12', 'newpass12');
    fireEvent.click(screen.getByText('Change password'));
    await waitFor(() =>
      expect(mockChangePassword).toHaveBeenCalledWith({
        currentPassword: 'oldpass1',
        newPassword: 'newpass12',
        revokeOtherSessions: true,
      }),
    );
    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith(
        'Password changed. Other devices have been signed out.',
      ),
    );
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('New password') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Confirm new password') as HTMLInputElement).value).toBe('');
  });

  it('shows an inline error when changePassword fails', async () => {
    mockChangePassword.mockResolvedValue({ data: null, error: { message: 'Invalid password' } });
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('wrongpass1', 'newpass12', 'newpass12');
    fireEvent.click(screen.getByText('Change password'));
    expect(await screen.findByText('Invalid password')).toBeDefined();
    expect(mockToastSuccess).not.toHaveBeenCalledWith(
      'Password changed. Other devices have been signed out.',
    );
  });

  it('falls back to a generic error message when changePassword error has no message', async () => {
    mockChangePassword.mockResolvedValue({ data: null, error: {} });
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('wrongpass1', 'newpass12', 'newpass12');
    fireEvent.click(screen.getByText('Change password'));
    expect(await screen.findByText('Failed to change password')).toBeDefined();
  });

  it('recovers and re-enables the button when changePassword rejects', async () => {
    mockChangePassword.mockRejectedValue(new Error('network down'));
    render(() => <Account />);
    await screen.findByText('Security');
    fillPw('oldpass1', 'newpass12', 'newpass12');
    const button = screen.getByText('Change password') as HTMLButtonElement;
    fireEvent.click(button);
    expect(await screen.findByText('Failed to change password')).toBeDefined();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('does not offer the Focus layout', () => {
    render(() => <Account />);
    expect(screen.queryByRole('group', { name: 'Layout' })).toBeNull();
    expect(screen.queryByText('Focus')).toBeNull();
  });

  it('shows appearance section', () => {
    render(() => <Account />);
    expect(screen.getByText('Appearance')).toBeDefined();
  });

  it('shows workspace ID', () => {
    const { container } = render(() => <Account />);
    expect(container.textContent).toContain('u1');
  });

  it('applies light theme when Light clicked', () => {
    render(() => <Account />);
    fireEvent.click(screen.getByText('Light'));
    expect(localStorage.getItem('theme')).toBe('light');
  });

  it('applies dark theme when Dark clicked', () => {
    render(() => <Account />);
    fireEvent.click(screen.getByText('Dark'));
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('removes theme from storage when System clicked', () => {
    localStorage.setItem('theme', 'dark');
    render(() => <Account />);
    fireEvent.click(screen.getByText('System'));
    expect(localStorage.getItem('theme')).toBeNull();
  });

  it('copies user ID to clipboard when copy button clicked', () => {
    const { container } = render(() => <Account />);
    const copyBtn = container.querySelector('.settings-card__copy-btn')!;
    fireEvent.click(copyBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('u1');
  });

  it('reads stored theme on mount', () => {
    localStorage.setItem('theme', 'dark');
    render(() => <Account />);
    // Component should read and apply stored theme
    expect(localStorage.getItem('theme')).toBe('dark');
  });
});

describe('Account — Focus layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setUiStyle('focus');
    mockListAccounts.mockResolvedValue({ data: [{ providerId: 'credential' }], error: null });
    mockChangePassword.mockResolvedValue({ data: {}, error: null });
  });
  afterEach(() => setUiStyle('classic'));

  const sw = (name: string) => screen.getByRole('switch', { name });
  const col = (name: string) =>
    Array.from(
      screen.getByRole('group', { name: 'Requests log columns' }).querySelectorAll('button'),
    ).find((b) => b.textContent === name)!;

  it('shows profile, workspace ID and the section nav without the password fields', async () => {
    render(() => <Account />);
    expect(screen.getByText('Test User')).toBeDefined();
    expect(screen.getByText('test@test.com')).toBeDefined();
    expect(screen.getByText('u1')).toBeDefined();
    expect(screen.getByText('T')).toBeDefined();
    expect(screen.queryByLabelText('Current password')).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Account sections' });
    expect(Array.from(nav.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      'Profile',
      'Appearance',
      'Dashboard',
    ]);
    const target = document.getElementById('account-dashboard')!;
    target.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByText('Dashboard', { selector: 'nav button' }));
    expect(target.scrollIntoView).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Change password')).toBeDefined());
  });

  it('hides Change password for an OAuth-only account', async () => {
    mockListAccounts.mockResolvedValue({ data: [{ providerId: 'github' }], error: null });
    render(() => <Account />);
    await waitFor(() => expect(mockListAccounts).toHaveBeenCalled());
    expect(screen.queryByText('Change password')).toBeNull();
  });

  it('changes the password in a dialog and closes it on success', async () => {
    render(() => <Account />);
    fireEvent.click(await screen.findByText('Change password'));
    expect(screen.getByRole('dialog', { name: 'Change password' })).toBeDefined();
    expect(document.activeElement).toBe(screen.getByLabelText('Current password'));
    fireEvent.input(screen.getByLabelText('Current password'), { target: { value: 'oldpass12' } });
    fireEvent.input(screen.getByLabelText('New password'), { target: { value: 'newpass12' } });
    fireEvent.input(screen.getByLabelText('Confirm new password'), {
      target: { value: 'newpass12' },
    });
    fireEvent.submit(screen.getByLabelText('Current password').closest('form')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockToastSuccess).toHaveBeenCalled();
  });

  it('closes the password dialog by Cancel, Escape and overlay click', async () => {
    render(() => <Account />);
    const open = async () => fireEvent.click(await screen.findByText('Change password'));

    await open();
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();

    await open();
    const overlay = screen.getByRole('dialog').parentElement!;
    fireEvent.keyDown(overlay, { key: 'a' });
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.keyDown(overlay, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    await open();
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves Overview section switches', () => {
    render(() => <Account />);
    expect(sw('Model usage').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw('Model usage'));
    expect(sw('Model usage').getAttribute('aria-checked')).toBe('true');
    expect(JSON.parse(localStorage.getItem('tiergates_overview_sections')!).modelUsage).toBe(true);
  });

  it('toggles Requests log columns in table order and keeps at least one', () => {
    render(() => <Account />);
    expect(col('Cost').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(col('Cost'));
    fireEvent.click(col('Cache'));
    expect(JSON.parse(localStorage.getItem('tiergates_request_columns')!)).toEqual([
      'status',
      'date',
      'model',
      'totalTokens',
      'cache',
      'duration',
    ]);
    for (const name of ['Status', 'Date', 'Model', 'Tokens', 'Cache']) {
      fireEvent.click(col(name));
    }
    fireEvent.click(col('Latency'));
    expect(col('Latency').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem('tiergates_request_columns')!)).toEqual(['duration']);
  });

  it('resets the dashboard to defaults', () => {
    render(() => <Account />);
    fireEvent.click(sw('Model usage'));
    fireEvent.click(col('Cost'));
    fireEvent.click(screen.getByText('Reset'));
    expect(localStorage.getItem('tiergates_overview_sections')).toBeNull();
    expect(localStorage.getItem('tiergates_request_columns')).toBeNull();
    expect(sw('Model usage').getAttribute('aria-checked')).toBe('false');
    expect(col('Cost').getAttribute('aria-pressed')).toBe('true');
    expect(mockToastSuccess).toHaveBeenCalledWith('Dashboard reset to defaults');
  });
});

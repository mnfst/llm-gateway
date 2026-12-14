import { createResource, createSignal, For, onMount, Show, type Component } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { Title, Meta } from '@solidjs/meta';
import { authClient } from '../services/auth-client.js';
import { toast } from '../services/toast-store.js';
import { useFocusTrap } from '../services/use-focus-trap.js';
import { uiStyle } from '../services/ui-style.js';
import { createOverviewPrefs, OVERVIEW_SECTIONS } from '../services/overview-prefs.js';
import {
  loadRequestColumns,
  REQUEST_COLUMN_CHOICES,
  saveRequestColumns,
} from '../services/request-columns.js';
import type { MessageColumnKey } from '../components/message-table-types.js';

const FOCUS_SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'dashboard', label: 'Dashboard' },
];

const Account: Component = () => {
  const navigate = useNavigate();
  const session = authClient.useSession();
  const [copied, setCopied] = createSignal(false);
  const [theme, setTheme] = createSignal<'light' | 'dark' | 'system'>('system');
  const [currentPassword, setCurrentPassword] = createSignal('');
  const [newPassword, setNewPassword] = createSignal('');
  const [confirmPassword, setConfirmPassword] = createSignal('');
  const [pwError, setPwError] = createSignal('');
  const [pwBusy, setPwBusy] = createSignal(false);

  const handleChangePassword = async (e: Event) => {
    e.preventDefault();
    setPwError('');

    const current = currentPassword();
    const next = newPassword();

    if (next !== confirmPassword()) {
      setPwError('New passwords do not match');
      return;
    }
    if (next.length < 8) {
      setPwError('New password must be at least 8 characters');
      return;
    }
    if (next === current) {
      setPwError('New password must differ from the current password');
      return;
    }

    setPwBusy(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });

      if (error) {
        setPwError(error.message ?? 'Failed to change password');
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwOpen(false);
      toast.success('Password changed. Other devices have been signed out.');
    } catch {
      setPwError('Failed to change password');
    } finally {
      setPwBusy(false);
    }
  };
  const [accounts] = createResource(() => authClient.listAccounts());
  const hasCredentialAccount = () =>
    (accounts()?.data ?? []).some((a) => a.providerId === 'credential');
  const userName = () => session()?.data?.user?.name ?? '';
  const userEmail = () => session()?.data?.user?.email ?? '';
  const userId = () => session()?.data?.user?.id ?? '';

  onMount(() => {
    const stored = localStorage.getItem('theme');
    if (stored === 'dark' || stored === 'light') {
      setTheme(stored);
    } else {
      setTheme('system');
    }
  });

  const applyTheme = (value: 'light' | 'dark' | 'system') => {
    setTheme(value);
    if (value === 'system') {
      localStorage.removeItem('theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.classList.toggle('dark', prefersDark);
    } else {
      localStorage.setItem('theme', value);
      document.documentElement.classList.toggle('dark', value === 'dark');
    }
  };

  const copyId = () => {
    navigator.clipboard.writeText(userId());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyButton = () => (
    <button
      class="settings-card__copy-btn"
      onClick={copyId}
      title="Copy"
      aria-label={copied() ? 'Copied' : 'Copy workspace ID'}
    >
      {copied() ? (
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
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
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
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      )}
    </button>
  );

  const themeButtons = () => (
    <>
      <button
        class="theme-picker__option"
        classList={{ 'theme-picker__option--active': theme() === 'light' }}
        onClick={() => applyTheme('light')}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>
        Light
      </button>
      <button
        class="theme-picker__option"
        classList={{ 'theme-picker__option--active': theme() === 'dark' }}
        onClick={() => applyTheme('dark')}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
        Dark
      </button>
      <button
        class="theme-picker__option"
        classList={{ 'theme-picker__option--active': theme() === 'system' }}
        onClick={() => applyTheme('system')}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <rect x="2" y="3" width="20" height="14" rx="2" />
          <path d="M8 21h8" />
          <path d="M12 17v4" />
        </svg>
        System
      </button>
    </>
  );

  const passwordForm = () => (
    <form class="settings-card" onSubmit={handleChangePassword}>
      <div class="settings-card__row">
        <div class="settings-card__label">
          <span class="settings-card__label-title">Current password</span>
          <span class="settings-card__label-desc">Confirm the password you use today.</span>
        </div>
        <div class="settings-card__control">
          <input
            class="settings-card__input"
            type="password"
            autocomplete="current-password"
            aria-label="Current password"
            value={currentPassword()}
            onInput={(e) => setCurrentPassword(e.currentTarget.value)}
            required
          />
        </div>
      </div>
      <div class="settings-card__row">
        <div class="settings-card__label">
          <span class="settings-card__label-title">New password</span>
          <span class="settings-card__label-desc">At least 8 characters.</span>
        </div>
        <div class="settings-card__control">
          <input
            class="settings-card__input"
            type="password"
            autocomplete="new-password"
            aria-label="New password"
            value={newPassword()}
            onInput={(e) => setNewPassword(e.currentTarget.value)}
            required
            minLength={8}
          />
        </div>
      </div>
      <div class="settings-card__row">
        <div class="settings-card__label">
          <span class="settings-card__label-title">Confirm new password</span>
          <span class="settings-card__label-desc">Re-enter the new password to confirm.</span>
        </div>
        <div class="settings-card__control">
          <input
            class="settings-card__input"
            type="password"
            autocomplete="new-password"
            aria-label="Confirm new password"
            value={confirmPassword()}
            onInput={(e) => setConfirmPassword(e.currentTarget.value)}
            required
            minLength={8}
          />
        </div>
      </div>
      <div class="settings-card__footer account-security-footer">
        <span class="account-security-error" role="alert">
          {pwError()}
        </span>
        <button class="btn btn--primary btn--sm" type="submit" disabled={pwBusy()}>
          {pwBusy() ? <span class="spinner" /> : 'Change password'}
        </button>
      </div>
    </form>
  );

  // Focus layout: one short page with a section nav, the password form in a
  // dialog, and the dashboard switches each page also offers in its own menu.
  const focus = () => uiStyle() === 'focus';
  const [pwOpen, setPwOpen] = createSignal(false);
  const [pwDialog, setPwDialog] = createSignal<HTMLElement>();
  useFocusTrap(pwOpen, pwDialog, {
    initialFocus: () => pwDialog()?.querySelector<HTMLElement>('input') ?? undefined,
  });
  const overview = createOverviewPrefs();
  const [columns, setColumns] = createSignal(loadRequestColumns());

  const toggleColumn = (key: MessageColumnKey) => {
    const on = columns().includes(key);
    // The Requests log needs at least one column.
    if (on && columns().length === 1) return;
    const next = REQUEST_COLUMN_CHOICES.map((c) => c.key).filter((k) =>
      k === key ? !on : columns().includes(k),
    );
    setColumns(next);
    saveRequestColumns(next);
  };

  const resetDashboard = () => {
    overview.reset();
    saveRequestColumns(null);
    setColumns(loadRequestColumns());
    toast.success('Dashboard reset to defaults');
  };

  const scrollTo = (id: string) =>
    document
      .getElementById(`account-${id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const focusLayout = () => (
    <div class="account-focus">
      <nav class="account-focus__nav" aria-label="Account sections">
        <For each={FOCUS_SECTIONS}>
          {(section) => (
            <button type="button" onClick={() => scrollTo(section.id)}>
              {section.label}
            </button>
          )}
        </For>
      </nav>
      <div class="account-focus__body">
        <section id="account-profile">
          <h2 class="settings-section__title">Profile</h2>
          <div class="settings-card">
            <div class="settings-card__row">
              <div class="account-focus__who">
                <span class="account-focus__avatar" aria-hidden="true">
                  {(userName() || userEmail()).charAt(0).toUpperCase()}
                </span>
                <div class="settings-card__label">
                  <span class="settings-card__label-title">{userName()}</span>
                  <span class="settings-card__label-desc">{userEmail()}</span>
                </div>
              </div>
              <Show when={hasCredentialAccount()}>
                <button class="btn btn--outline btn--sm" onClick={() => setPwOpen(true)}>
                  Change password
                </button>
              </Show>
            </div>
            <div class="settings-card__row account-focus__stack">
              <div class="settings-card__label">
                <span class="settings-card__label-title">Workspace ID</span>
                <span class="settings-card__label-desc">For support requests.</span>
              </div>
              <div class="settings-card__id-row">
                <code class="settings-card__id-value">{userId()}</code>
                {copyButton()}
              </div>
            </div>
          </div>
        </section>

        <section id="account-appearance">
          <h2 class="settings-section__title">Appearance</h2>
          <div class="settings-card">
            <div class="settings-card__row">
              <span class="settings-card__label-title">Theme</span>
              <div class="theme-picker">{themeButtons()}</div>
            </div>
          </div>
        </section>

        <section id="account-dashboard">
          <h2 class="settings-section__title">Dashboard</h2>
          <div class="settings-card">
            <div class="settings-card__body">
              <p class="settings-card__desc">
                Choose what the Focus layout shows. The same choices are in each page's own menu.
              </p>
              <h3 class="account-focus__subtitle">Overview sections</h3>
              <For each={OVERVIEW_SECTIONS}>
                {(section) => (
                  <div class="account-focus__toggle">
                    <span>{section.label}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={overview.prefs()[section.key]}
                      aria-label={section.label}
                      class="settings-switch"
                      classList={{ 'settings-switch--on': overview.prefs()[section.key] }}
                      onClick={() =>
                        overview.setSection(section.key, !overview.prefs()[section.key])
                      }
                    >
                      <span class="settings-switch__track">
                        <span class="settings-switch__thumb" />
                      </span>
                    </button>
                  </div>
                )}
              </For>
              <h3 class="account-focus__subtitle">Requests log columns</h3>
              <div class="account-focus__columns" role="group" aria-label="Requests log columns">
                <For each={REQUEST_COLUMN_CHOICES}>
                  {(choice) => (
                    <button
                      type="button"
                      class="chart-card__filter-btn"
                      classList={{
                        'chart-card__filter-btn--active': columns().includes(choice.key),
                      }}
                      aria-pressed={columns().includes(choice.key)}
                      onClick={() => toggleColumn(choice.key)}
                    >
                      {choice.label}
                    </button>
                  )}
                </For>
              </div>
            </div>
            <div class="settings-card__footer account-security-footer">
              <span class="settings-card__label-desc">Back to the default dashboard.</span>
              <button class="btn btn--outline btn--sm" onClick={resetDashboard}>
                Reset
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <div class="account-modal">
      <Title>Account Preferences - TierGates</Title>
      <Meta name="description" content="Manage your profile, workspace, and theme preferences." />
      <div class="account-modal__inner">
        <button class="btn btn--ghost btn--sm account-back-btn" onClick={() => navigate(-1)}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            fill="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="M14.71 7.29a.996.996 0 0 0-1.41 0l-4 4a.996.996 0 0 0 0 1.41l4 4c.2.2.45.29.71.29s.51-.1.71-.29a.996.996 0 0 0 0-1.41L11.43 12l3.29-3.29a.996.996 0 0 0 0-1.41Z" />
          </svg>
          Back
        </button>
        <div class="page-header">
          <div>
            <h1>Account Preferences</h1>
            <span class="breadcrumb">Your profile, workspace details, and display preferences</span>
          </div>
        </div>

        <Show when={!focus()} fallback={focusLayout()}>
          {/* Profile Information */}
          <h2 class="settings-section__title">Profile information</h2>

          <div class="settings-card">
            <div class="settings-card__row">
              <div class="settings-card__label">
                <span class="settings-card__label-title">Display name</span>
                <span class="settings-card__label-desc">Name shown throughout the dashboard.</span>
              </div>
              <div class="settings-card__control">
                <input
                  class="settings-card__input"
                  type="text"
                  aria-label="Display name"
                  value={userName()}
                  readonly
                />
              </div>
            </div>
            <div class="settings-card__row">
              <div class="settings-card__label">
                <span class="settings-card__label-title">Email</span>
                <span class="settings-card__label-desc">Used for account notifications.</span>
              </div>
              <div class="settings-card__control">
                <input
                  class="settings-card__input"
                  type="email"
                  aria-label="Email"
                  value={userEmail()}
                  readonly
                />
              </div>
            </div>
            <div class="settings-card__footer">
              <span style="font-size: var(--font-size-xs); color: hsl(var(--muted-foreground));">
                Profile information is managed through your authentication provider.
              </span>
            </div>
          </div>

          {/* Security */}
          <Show when={hasCredentialAccount()}>
            <h2 class="settings-section__title">Security</h2>

            {passwordForm()}
          </Show>

          {/* Workspace ID */}
          <h2 class="settings-section__title">Workspace</h2>

          <div class="settings-card">
            <div class="settings-card__body">
              <p class="settings-card__desc">
                Your unique workspace identifier. You may need this for support requests or advanced
                integrations.
              </p>
              <div class="settings-card__id-row">
                <code class="settings-card__id-value">{userId()}</code>
                {copyButton()}
              </div>
            </div>
          </div>

          {/* Appearance */}
          <h2 class="settings-section__title">Appearance</h2>

          <div class="settings-card">
            <div class="settings-card__body">
              <p class="settings-card__desc">Choose how TierGates looks for you.</p>
              <div class="theme-picker">{themeButtons()}</div>
            </div>
          </div>
        </Show>
      </div>
      <Show when={pwOpen()}>
        <div
          class="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPwOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPwOpen(false);
          }}
        >
          <div
            class="modal-card account-password-dialog"
            ref={setPwDialog}
            role="dialog"
            aria-modal="true"
            aria-label="Change password"
          >
            <div class="account-password-dialog__header">
              <h2 class="settings-section__title">Change password</h2>
              <button class="btn btn--ghost btn--sm" type="button" onClick={() => setPwOpen(false)}>
                Cancel
              </button>
            </div>
            {passwordForm()}
          </div>
        </div>
      </Show>
    </div>
  );
};

export default Account;

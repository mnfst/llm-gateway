import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';

// The Connect a platform block has its own tests (ConnectPlatformBlock.test.tsx).
vi.mock('../../src/components/ConnectPlatformBlock.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="connect-platform"
      data-agent={props.agentName}
      data-api-key={props.apiKey}
      data-platform={props.platform ?? ''}
      data-variant={props.variant}
      data-picker={String(props.platformPicker)}
    />
  ),
}));

import KeyReadyModal from '../../src/components/KeyReadyModal';

const renderModal = (apiKey: string | undefined) => {
  const onClose = vi.fn();
  const result = render(() => (
    <KeyReadyModal apiKey={apiKey} agentName="my-key" platform="nanobot" onClose={onClose} />
  ));
  return { ...result, onClose };
};

describe('KeyReadyModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing without a new key', () => {
    const { container } = renderModal(undefined);
    expect(container.querySelector('.modal-card')).toBeNull();
  });

  it('shows the block with the new key, bare, inside a titled dialog', () => {
    renderModal('mnfst_fresh');
    const dialog = screen.getByRole('dialog', { name: 'Your key is ready' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain("You find them again in this key's Settings, where");
    const block = screen.getByTestId('connect-platform');
    expect(block.getAttribute('data-agent')).toBe('my-key');
    expect(block.getAttribute('data-api-key')).toBe('mnfst_fresh');
    expect(block.getAttribute('data-platform')).toBe('nanobot');
    expect(block.getAttribute('data-variant')).toBe('plain');
    // The New key dialog already asked for the platform: no picker here.
    expect(block.getAttribute('data-picker')).toBe('false');
  });

  it('puts the focus on Done', () => {
    renderModal('mnfst_fresh');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));
  });

  it('closes on Done, on the overlay and on Escape', () => {
    const { container, onClose } = renderModal('mnfst_fresh');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(container.querySelector('.modal-overlay')!);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('stays open on a click inside the card or on another key', () => {
    const { onClose } = renderModal('mnfst_fresh');
    fireEvent.click(screen.getByRole('dialog'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
  });
});

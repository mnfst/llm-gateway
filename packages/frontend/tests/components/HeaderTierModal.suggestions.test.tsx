import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@solidjs/testing-library';

const mockCreateHeaderTier = vi.fn();
const mockGetSeenHeaders = vi.fn();
vi.mock('../../src/services/api/header-tiers.js', () => ({
  createHeaderTier: (...args: unknown[]) => mockCreateHeaderTier(...args),
  updateHeaderTier: vi.fn(),
  getSeenHeaders: (...args: unknown[]) => mockGetSeenHeaders(...args),
  setHeaderTierResponseMode: vi.fn(),
}));

import HeaderTierModal from '../../src/components/HeaderTierModal';

// The dialog with its real combo boxes (HeaderTierModal.test.tsx replaces them).
function renderDialog() {
  const { container } = render(() => (
    <HeaderTierModal agentName="demo" existingTiers={[]} onClose={vi.fn()} onSaved={vi.fn()} />
  ));
  const [key, value] = Array.from(
    container.querySelectorAll<HTMLInputElement>('.header-combo__input'),
  );
  return { key: key!, value: value! };
}

const options = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('HeaderTierModal header suggestions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSeenHeaders.mockResolvedValue([
      { key: 'x-app', count: 12453, top_values: ['cli', 'web'], sdks: ['openai-js'] },
    ]);
    mockCreateHeaderTier.mockResolvedValue({ id: 'ht-new' });
  });

  it('lists the seen headers, then the values of the picked one', async () => {
    const { key, value } = renderDialog();
    expect(mockGetSeenHeaders).toHaveBeenCalledWith('demo');
    fireEvent.focus(key);
    await waitFor(() => expect(options()).toEqual(['x-appopenai-js12453× · cli · web']));

    fireEvent.mouseDown(screen.getByRole('option'));
    expect(key.value).toBe('x-app');
    fireEvent.focus(value);
    expect(options()).toEqual(['cli', 'web']);
  });

  it('accepts a header that is not suggested, typed by hand', async () => {
    const { key, value } = renderDialog();
    fireEvent.input(screen.getByLabelText('Tier name'), { target: { value: 'Rare' } });
    fireEvent.input(key, { target: { value: 'x-rare' } });
    expect(screen.getByText('Use "x-rare" as a custom header')).toBeDefined();
    fireEvent.input(value, { target: { value: 'yes' } });
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() =>
      expect(mockCreateHeaderTier).toHaveBeenCalledWith(
        'demo',
        expect.objectContaining({ name: 'Rare', header_key: 'x-rare', header_value: 'yes' }),
      ),
    );
  });
});

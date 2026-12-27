import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { copyText } from '../../src/services/clipboard';

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

describe('copyText', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let copied: string | null;

  beforeEach(() => {
    copied = null;
    // jsdom has no execCommand: the stub reads what the helper selected.
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
  });

  afterEach(() => {
    delete (document as unknown as { execCommand?: unknown }).execCommand;
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    document.body.innerHTML = '';
  });

  it('uses the Clipboard API when the browser has it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    await copyText('hello');
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it('copies through a textarea on a plain-HTTP page, where the API is missing', async () => {
    setClipboard(undefined);
    await copyText('mnfst_secret');
    expect(copied).toBe('mnfst_secret');
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    // The helper leaves no field behind.
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('falls back to the textarea when the Clipboard API refuses', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) });
    await copyText('after refusal');
    expect(copied).toBe('after refusal');
  });

  it('gives focus back to the button, and works inside an open dialog', async () => {
    setClipboard(undefined);
    document.body.innerHTML = '<div role="dialog"><button id="copy">Copy</button></div>';
    const button = document.getElementById('copy') as HTMLButtonElement;
    const dialog = button.parentElement!;
    button.focus();
    let host: Element | null = null;
    (document.execCommand as ReturnType<typeof vi.fn>).mockImplementation(() => {
      host = document.activeElement!.parentElement;
      return true;
    });
    await copyText('in dialog');
    expect(host).toBe(dialog);
    expect(document.activeElement).toBe(button);
  });

  it('rejects when the browser refuses both ways', async () => {
    setClipboard(undefined);
    (document.execCommand as ReturnType<typeof vi.fn>).mockReturnValue(false);
    await expect(copyText('x')).rejects.toThrow('Clipboard unavailable');
  });

  it('rejects when execCommand throws, and still removes its field', async () => {
    setClipboard(undefined);
    (document.execCommand as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('blocked');
    });
    await expect(copyText('x')).rejects.toThrow('Clipboard unavailable');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('rejects when the browser has neither way', async () => {
    setClipboard({});
    delete (document as unknown as { execCommand?: unknown }).execCommand;
    await expect(copyText('x')).rejects.toThrow('Clipboard unavailable');
  });
});

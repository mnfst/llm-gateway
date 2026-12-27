/**
 * Copy through a hidden textarea and `document.execCommand('copy')`. Browsers
 * keep this path on a page that is not a secure context, where
 * `navigator.clipboard` does not exist: a self-hosted Manifest opened on a
 * plain-HTTP LAN or tailnet address.
 */
function copyWithTextarea(text: string): boolean {
  if (typeof document.execCommand !== 'function') return false;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  // Off screen, and 16px so iOS does not zoom on focus.
  field.style.cssText = 'position:fixed;top:0;left:-9999px;font-size:16px;opacity:0;';
  // Inside the open dialog when there is one: a focus trap keeps focus there.
  const host = active?.closest('[role="dialog"]') ?? document.body;
  host.appendChild(field);
  try {
    field.focus();
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    active?.focus();
  }
}

/**
 * Put `text` on the clipboard. Uses the Clipboard API, and falls back to the
 * textarea copy when the API is missing or refuses. Rejects when both fail, so
 * a caller can tell the user to copy by hand.
 */
export async function copyText(text: string): Promise<void> {
  const api = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (api && typeof api.writeText === 'function') {
    try {
      await api.writeText(text);
      return;
    } catch {
      // Refused (permission, focus): the textarea copy may still work.
    }
  }
  if (!copyWithTextarea(text)) throw new Error('Clipboard unavailable');
}

import { createSignal, type Component } from 'solid-js';
import { copyText } from '../services/clipboard.js';

/**
 * Copies `text`. Without a `label` it is the small icon button of a code block.
 * With one ("Copy URL") it is a regular outlined button that reads "Copied" for
 * two seconds, for a value the user must not miss.
 */
const CopyButton: Component<{ text: string; disabled?: boolean; label?: string }> = (props) => {
  const [copied, setCopied] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  const handleCopy = async () => {
    if (props.disabled) return;
    try {
      await copyText(props.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
      setTimeout(() => setFailed(false), 2000);
    }
  };

  return (
    <button
      type="button"
      classList={{
        'modal-terminal__copy': !props.label,
        'modal-terminal__copy--disabled': !props.label && !!props.disabled,
        'btn btn--outline btn--sm copy-button--labelled': !!props.label,
      }}
      onClick={handleCopy}
      disabled={props.disabled}
      title={props.label ? undefined : props.disabled ? 'Reveal key first' : 'Copy'}
      aria-label={
        // A labelled button is named by its own text.
        props.label
          ? undefined
          : props.disabled
            ? 'Copy disabled'
            : copied()
              ? 'Copied'
              : failed()
                ? 'Copy failed'
                : 'Copy to clipboard'
      }
    >
      {copied() ? (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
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
          aria-hidden="true"
        >
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
        </svg>
      )}
      {props.label && <span>{copied() ? 'Copied' : failed() ? 'Copy failed' : props.label}</span>}
    </button>
  );
};

export default CopyButton;

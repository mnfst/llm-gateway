import { createSignal, onCleanup, onMount, Show, type Component } from 'solid-js';
import ErrorState from './ErrorState.jsx';
import { hasReloaded, rememberReload } from '../services/chunk-reload-flag.js';

/** Reloading while the server is unreachable would swap the dashboard for a browser error page. */
async function canReload(): Promise<boolean> {
  try {
    const res = await fetch('/', {
      cache: 'no-store',
      // A login proxy in front of Manifest may redirect to another origin: still reachable.
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

/** Shown in place of a page whose code failed to load. Reloads once by itself, then on request. */
const PageLoadError: Component<{ chunk: string }> = (props) => {
  const [recovering, setRecovering] = createSignal(!hasReloaded(props.chunk));
  let left = false;

  const retry = async () => {
    if ((await canReload()) && !left) window.location.reload();
  };

  const recover = async () => {
    if (hasReloaded(props.chunk)) return;
    if ((await canReload()) && !left && rememberReload(props.chunk)) window.location.reload();
    else setRecovering(false);
  };

  onMount(() => {
    void recover();
    window.addEventListener('online', recover);
  });
  onCleanup(() => {
    left = true;
    window.removeEventListener('online', recover);
  });

  return (
    <Show
      when={!recovering()}
      fallback={
        <div class="empty-state" role="status">
          Loading...
        </div>
      }
    >
      <ErrorState
        title="This page could not be loaded"
        message="Check your connection, then try again."
        onRetry={() => void retry()}
      />
    </Show>
  );
};

export default PageLoadError;

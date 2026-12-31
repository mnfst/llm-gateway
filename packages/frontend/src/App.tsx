import { useLocation, useNavigate } from '@solidjs/router';
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
  Show,
  Suspense,
  type ParentComponent,
} from 'solid-js';
import Header from './components/Header.jsx';
import Sidebar from './components/Sidebar.jsx';
import AuthGuard from './components/AuthGuard.jsx';
import VersionIndicator from './components/VersionIndicator.jsx';
import UsageLimitBanner from './components/UsageLimitBanner.jsx';
import SubscriptionRequiredModal from './components/SubscriptionRequiredModal.jsx';
import { authClient } from './services/auth-client.js';
import { connectSse } from './services/sse.js';
import { takeDestination } from './services/pending-destination.js';
import { loadProviderCatalog } from './services/provider-catalog-store.js';
import { RightSidebarProvider, useRightSidebar } from './services/right-sidebar.jsx';

// Dev-only gateway tester. Gating the dynamic import behind the compile-time
// `__DEV_MODE__` flag lets rollup drop both the component and its transitive
// deps from production/self-hosted bundles — a static import can leak in when
// transitive deps have side effects, since `define` runs after graph build.
const WingmanDevTools = __DEV_MODE__
  ? lazy(() => import('./components/WingmanDevTools.jsx'))
  : null;

const SseConnector: ParentComponent = (props) => {
  const session = authClient.useSession();
  const sessionId = createMemo(() => session().data?.session.id);
  // Signing in as someone else in another tab swaps the session under this one:
  // leave the stream of the previous login and join the new one.
  createEffect(() => {
    const id = sessionId();
    if (id) onCleanup(connectSse(id));
  });
  return <>{props.children}</>;
};

const AppInner: ParentComponent = (props) => {
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = createSignal(false);
  // The sidebar is global and rendered identically on every authenticated
  // route. Guest/setup routes never reach this component, so we show the
  // sidebar everywhere except the root redirect ("/") which navigates away
  // immediately and needs no nav chrome.
  const showSidebar = () => location.pathname !== '/';
  const { content: rightSidebar } = useRightSidebar();
  // Every page names and draws the providers only the catalog knows.
  void loadProviderCatalog();

  const navigate = useNavigate();
  // A page asked for before sign-up (a model's "Get" link) opens once the
  // person reaches the dashboard. "/" only redirects, maybe to the welcome
  // steps, so the page waits for the next one.
  createEffect(() => {
    if (location.pathname === '/') return;
    const destination = takeDestination();
    if (destination && destination !== location.pathname) navigate(destination, { replace: true });
  });

  createEffect<string | undefined>((previousPath) => {
    const currentPath = location.pathname;
    if (currentPath === previousPath) return currentPath;
    setMobileNavOpen(false);
    return currentPath;
  });

  return (
    <div class="app-shell">
      <a href="#main-content" class="skip-link">
        Skip to main content
      </a>
      <Header
        showMobileNavToggle={showSidebar()}
        mobileNavOpen={mobileNavOpen()}
        onMobileNavToggle={() => setMobileNavOpen((open) => !open)}
      />
      <Show when={showSidebar()}>
        <Show when={mobileNavOpen()}>
          <button
            type="button"
            class="mobile-nav-backdrop"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
          />
        </Show>
      </Show>
      <div class="app-body" classList={{ 'app-body--with-sidebar': showSidebar() }}>
        <Show when={showSidebar()}>
          <Sidebar mobileOpen={mobileNavOpen()} onNavigate={() => setMobileNavOpen(false)} />
        </Show>
        <main
          id="main-content"
          class="main-content"
          classList={{ 'main-content--full': !showSidebar() }}
          aria-label="Dashboard content"
        >
          <div class="plan-banners">
            <UsageLimitBanner />
          </div>
          <SubscriptionRequiredModal />
          {props.children}
        </main>
        {rightSidebar()}
      </div>
      <VersionIndicator />
      {__DEV_MODE__ && WingmanDevTools && (
        <Suspense fallback={null}>
          <WingmanDevTools />
        </Suspense>
      )}
    </div>
  );
};

const App: ParentComponent = (props) => {
  return (
    <AuthGuard>
      <SseConnector>
        <RightSidebarProvider>
          <AppInner>{props.children}</AppInner>
        </RightSidebarProvider>
      </SseConnector>
    </AuthGuard>
  );
};

export default App;

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@solidjs/testing-library";

const routerState = vi.hoisted(() => ({
  pathname: "/",
}));

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@solidjs/router", () => ({
  useLocation: () => routerState,
  useNavigate: () => navigateMock,
}));

vi.mock("../../src/components/Header.jsx", () => ({
  default: (props: any) => (
    <div data-testid="header">
      Header
      {props.showMobileNavToggle && (
        <button
          data-testid="mobile-nav-toggle"
          aria-expanded={String(props.mobileNavOpen)}
          onClick={props.onMobileNavToggle}
        >
          Menu
        </button>
      )}
    </div>
  ),
}));

vi.mock("../../src/components/Sidebar.jsx", () => ({
  default: (props: any) => (
    <div data-testid="sidebar" data-mobile-open={props.mobileOpen ? "true" : "false"}>
      Sidebar
    </div>
  ),
}));

vi.mock("../../src/components/AuthGuard.jsx", () => ({
  default: (props: any) => <div data-testid="auth-guard">{props.children}</div>,
}));

vi.mock("../../src/components/SubscriptionRequiredModal.jsx", () => ({
  default: () => <div data-testid="subscription-required-modal" />,
}));


const sse = vi.hoisted(() => ({ connect: vi.fn(), stop: vi.fn() }));
const auth = vi.hoisted(() => ({ setSessionId: (_id: string | null) => {} }));

vi.mock("../../src/services/auth-client.js", async () => {
  const { createSignal } = await import("solid-js");
  const [id, setId] = createSignal<string | null>("session-a");
  auth.setSessionId = setId;
  return {
    authClient: {
      useSession: () => () => ({ data: id() ? { session: { id: id() } } : null }),
    },
  };
});

vi.mock("../../src/services/sse.js", () => ({
  connectSse: (sessionId: string) => {
    sse.connect(sessionId);
    return () => sse.stop(sessionId);
  },
  analyticsPing: () => 0,
}));

import App from "../../src/App";

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  navigateMock.mockClear();
  routerState.pathname = "/";
});

describe("App page asked for before sign-up", () => {
  const remember = (path: string) =>
    localStorage.setItem(
      "manifest_pending_destination",
      JSON.stringify({ path, at: Date.now() }),
    );

  it("waits while the root path only redirects", () => {
    remember("/models/anthropic/claude-opus-4-6");
    render(() => <App>content</App>);
    expect(navigateMock).not.toHaveBeenCalled();
    expect(localStorage.getItem("manifest_pending_destination")).not.toBeNull();
  });

  it("opens it once the person reaches the dashboard, and only once", () => {
    remember("/models/anthropic/claude-opus-4-6");
    routerState.pathname = "/overview";
    render(() => <App>content</App>);
    expect(navigateMock).toHaveBeenCalledWith("/models/anthropic/claude-opus-4-6", {
      replace: true,
    });
    expect(localStorage.getItem("manifest_pending_destination")).toBeNull();
  });

  it("does not move a person who is already on it", () => {
    remember("/models/anthropic/claude-opus-4-6");
    routerState.pathname = "/models/anthropic/claude-opus-4-6";
    render(() => <App>content</App>);
    expect(navigateMock).not.toHaveBeenCalled();
    expect(localStorage.getItem("manifest_pending_destination")).toBeNull();
  });
});

describe("App live events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.setSessionId("session-a");
  });

  it("opens one stream for the session and closes it on unmount", () => {
    const { unmount } = render(() => <App />);
    expect(sse.connect.mock.calls).toEqual([["session-a"]]);
    unmount();
    expect(sse.stop.mock.calls).toEqual([["session-a"]]);
  });

  it("leaves the previous login's stream when the session changes", () => {
    render(() => <App />);
    auth.setSessionId("session-b");
    expect(sse.stop.mock.calls).toEqual([["session-a"]]);
    expect(sse.connect.mock.calls).toEqual([["session-a"], ["session-b"]]);
  });

  it("closes the stream and opens none once signed out", () => {
    render(() => <App />);
    auth.setSessionId(null);
    expect(sse.stop.mock.calls).toEqual([["session-a"]]);
    expect(sse.connect).toHaveBeenCalledTimes(1);
  });
});

describe("App", () => {
  it("renders the app shell", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector(".app-shell")).not.toBeNull();
  });

  it("renders AuthGuard wrapper", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="auth-guard"]')).not.toBeNull();
  });

  it("renders Header", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="header"]')).not.toBeNull();
  });

  it("renders main content area", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector(".main-content")).not.toBeNull();
  });

  it("mounts the subscription required modal", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="subscription-required-modal"]')).not.toBeNull();
  });

  it("does not show sidebar on root redirect path /", () => {
    // The root "/" is a transient redirect — sidebar is intentionally hidden
    routerState.pathname = "/";
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="sidebar"]')).toBeNull();
  });

  it("does not show mobile navigation toggle on root redirect path", () => {
    routerState.pathname = "/";
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="mobile-nav-toggle"]')).toBeNull();
  });
});

describe("App with authenticated paths", () => {
  it("shows sidebar on /agents/ paths", () => {
    routerState.pathname = "/agents/demo";

    const { container } = render(() => <App />);

    expect(container.querySelector('[data-testid="sidebar"]')).not.toBeNull();
    expect(container.querySelector(".app-body--with-sidebar")).not.toBeNull();
  });

  it("shows sidebar on /overview path", () => {
    routerState.pathname = "/overview";
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-testid="sidebar"]')).not.toBeNull();
    expect(container.querySelector(".app-body--with-sidebar")).not.toBeNull();
  });

  it("opens and closes the mobile sidebar drawer", () => {
    routerState.pathname = "/agents/demo";

    const { container } = render(() => <App />);
    const toggle = container.querySelector('[data-testid="mobile-nav-toggle"]');
    const sidebar = container.querySelector('[data-testid="sidebar"]');

    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar?.getAttribute("data-mobile-open")).toBe("false");

    fireEvent.click(toggle!);

    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(sidebar?.getAttribute("data-mobile-open")).toBe("true");
    expect(container.querySelector(".mobile-nav-backdrop")).not.toBeNull();

    fireEvent.click(container.querySelector(".mobile-nav-backdrop")!);

    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar?.getAttribute("data-mobile-open")).toBe("false");
    expect(container.querySelector(".mobile-nav-backdrop")).toBeNull();
  });
});

describe("App structure", () => {
  it("renders app-body container", () => {
    const { container } = render(() => <App />);
    expect(container.querySelector(".app-body")).not.toBeNull();
  });

  it("has aria-label on main content", () => {
    const { container } = render(() => <App />);
    const main = container.querySelector('main[aria-label="Dashboard content"]');
    expect(main).not.toBeNull();
  });

  it("renders skip-to-content link", () => {
    const { container } = render(() => <App />);
    const skipLink = container.querySelector('a.skip-link[href="#main-content"]');
    expect(skipLink).not.toBeNull();
    expect(skipLink?.textContent).toBe("Skip to main content");
  });

  it("main content has matching id for skip link", () => {
    const { container } = render(() => <App />);
    const main = container.querySelector("main#main-content");
    expect(main).not.toBeNull();
  });
});

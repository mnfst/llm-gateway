import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@solidjs/testing-library";

// Hoisted mutable state so individual tests can override pathname
let mockPathname = "/keys/my-agent";
const mockParams = { agentName: "my-agent" };

vi.mock("@solidjs/router", () => ({
  useParams: () => mockParams,
  useLocation: () => ({ pathname: mockPathname }),
  A: (props: any) => (
    <a
      href={props.href}
      role={props.role}
      aria-selected={props["aria-selected"]}
      class={[props.class, props.classList?.["panel__tab--active"] ? "panel__tab--active" : ""]
        .filter(Boolean)
        .join(" ")}
    >
      {props.children}
    </a>
  ),
}));

vi.mock("@solidjs/meta", () => ({
  Title: (props: any) => <title>{props.children}</title>,
}));

vi.mock("../../src/services/agent-platform-store.js", () => ({
  agentPlatformIcon: () => undefined,
}));

// Default: no resolved display name (falls back to decoded slug)
let mockAgentDisplayName: string | null = null;
vi.mock("../../src/services/agent-display-name.js", () => ({
  agentDisplayName: () => mockAgentDisplayName,
}));

import AgentDetail from "../../src/pages/AgentDetail";

describe("AgentDetail", () => {
  beforeEach(() => {
    mockPathname = "/keys/my-agent";
    mockParams.agentName = "my-agent";
    mockAgentDisplayName = null;
  });

  it("renders the page title with the agent name", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("title")?.textContent).toBe("my-agent | Manifest");
  });

  it("renders a back-link to /keys", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const backLink = container.querySelector('a[href="/keys"]') as HTMLAnchorElement;
    expect(backLink).not.toBeNull();
    expect(backLink.textContent).toContain("Keys");
  });

  it("renders an H1 with the agent name", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("h1")?.textContent?.trim()).toBe("my-agent");
  });

  it("renders a tablist with exactly 6 tabs", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    const tabs = tablist!.querySelectorAll('[role="tab"]');
    expect(tabs.length).toBe(6);
  });

  it("renders tabs labeled Overview, Requests, Routing, Providers, Limits, Settings in order", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    const labels = Array.from(tabs).map((t) => t.textContent);
    expect(labels).toEqual(["Overview", "Requests", "Routing", "Providers", "Limits", "Settings"]);
  });

  it("Overview tab links to the agent root path", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[0].getAttribute("href")).toBe("/keys/my-agent");
  });

  it("Requests tab links to /keys/:name/requests and is active there", () => {
    mockPathname = "/keys/my-agent/requests";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[1].getAttribute("href")).toBe("/keys/my-agent/requests");
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs[0].getAttribute("aria-selected")).toBe("false");
  });

  it("Routing tab links to /keys/:name/routing", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[2].getAttribute("href")).toBe("/keys/my-agent/routing");
  });

  it("Providers tab links to /keys/:name/providers", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[3].getAttribute("href")).toBe("/keys/my-agent/providers");
  });

  it("Limits tab links to /keys/:name/guardrails", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[4].getAttribute("href")).toBe("/keys/my-agent/guardrails");
  });

  it("Settings tab links to /keys/:name/settings", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[5].getAttribute("href")).toBe("/keys/my-agent/settings");
  });

  it("marks Overview tab active when pathname is the agent root", () => {
    mockPathname = "/keys/my-agent";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]') as NodeListOf<HTMLAnchorElement>;
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[2].getAttribute("aria-selected")).toBe("false");
    expect(tabs[3].getAttribute("aria-selected")).toBe("false");
    expect(tabs[4].getAttribute("aria-selected")).toBe("false");
    expect(tabs[5].getAttribute("aria-selected")).toBe("false");
  });

  it("marks Overview tab active when pathname is /overview", () => {
    mockPathname = "/keys/my-agent/overview";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  });

  it("marks Routing tab active when pathname is /routing", () => {
    mockPathname = "/keys/my-agent/routing";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[0].getAttribute("aria-selected")).toBe("false");
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
  });

  it("marks Limits tab active when pathname is /guardrails", () => {
    mockPathname = "/keys/my-agent/guardrails";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[4].getAttribute("aria-selected")).toBe("true");
  });

  it("marks Providers tab active when pathname is /providers", () => {
    mockPathname = "/keys/my-agent/providers";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[3].getAttribute("aria-selected")).toBe("true");
  });

  it("marks Settings tab active when pathname starts with /settings", () => {
    mockPathname = "/keys/my-agent/settings/advanced";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[5].getAttribute("aria-selected")).toBe("true");
  });

  it("renders children inside the shell", () => {
    const { container } = render(() => (
      <AgentDetail>
        <div data-testid="child-content">Tab content</div>
      </AgentDetail>
    ));
    expect(container.querySelector('[data-testid="child-content"]')).not.toBeNull();
  });

  it("decodes URL-encoded agent names in title", () => {
    mockParams.agentName = "my%20agent";
    mockPathname = "/keys/my%20agent";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("title")?.textContent).toBe("my agent | Manifest");
    expect(container.querySelector("h1")?.textContent?.trim()).toBe("my agent");
  });

  it("does not show platform icon when agentPlatformIcon returns undefined", () => {
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("img")).toBeNull();
  });

  it("applies panel__tab--active class to the active tab", () => {
    mockPathname = "/keys/my-agent/routing";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[2].className).toContain("panel__tab--active");
    expect(tabs[0].className).not.toContain("panel__tab--active");
  });

  it("uses resolved display name in title when agentDisplayName is set", () => {
    mockAgentDisplayName = "My Cool Agent";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("title")?.textContent).toBe("My Cool Agent | Manifest");
  });

  it("renders the H1 with the display name when agentDisplayName is set", () => {
    mockAgentDisplayName = "My Cool Agent";
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("h1")?.textContent?.trim()).toBe("My Cool Agent");
  });

  it("falls back to decoded slug in title when agentDisplayName is null", () => {
    mockAgentDisplayName = null;
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("title")?.textContent).toBe("my-agent | Manifest");
  });

  it("renders the H1 with the decoded slug when agentDisplayName is null", () => {
    mockAgentDisplayName = null;
    const { container } = render(() => <AgentDetail>{null}</AgentDetail>);
    expect(container.querySelector("h1")?.textContent?.trim()).toBe("my-agent");
  });
});

describe("AgentDetail with platform icon", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("renders the platform icon and H1 when agentPlatformIcon is set", async () => {
    vi.doMock("../../src/services/agent-platform-store.js", () => ({
      agentPlatformIcon: () => "/icons/robot.svg",
    }));
    vi.doMock("../../src/services/agent-display-name.js", () => ({
      agentDisplayName: () => null,
    }));
    vi.doMock("@solidjs/router", () => ({
      useParams: () => ({ agentName: "my-agent" }),
      useLocation: () => ({ pathname: "/keys/my-agent" }),
      A: (props: any) => <a href={props.href} role={props.role}>{props.children}</a>,
    }));
    vi.doMock("@solidjs/meta", () => ({
      Title: (props: any) => <title>{props.children}</title>,
    }));

    const { default: AgentDetailWithIcon } = await import("../../src/pages/AgentDetail");
    const { container } = render(() => <AgentDetailWithIcon>{null}</AgentDetailWithIcon>);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toBe("/icons/robot.svg");
    expect(container.querySelector("h1")?.textContent?.trim()).toBe("my-agent");
  });
});

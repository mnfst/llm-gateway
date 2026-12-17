import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@solidjs/testing-library";

// Mock params with mutable state so individual tests can override agentName
const mockParams = { agentName: "demo-agent" };
const mockLocation = { search: "", hash: "" };

vi.mock("@solidjs/router", () => ({
  Navigate: (props: any) => <div data-testid="navigate" data-href={props.href} />,
  useParams: () => mockParams,
  useLocation: () => mockLocation,
}));

import AgentLimitsRedirect from "../../src/pages/AgentLimitsRedirect";
import AgentMessagesRedirect from "../../src/pages/AgentMessagesRedirect";

describe("AgentLimitsRedirect", () => {
  beforeEach(() => {
    mockParams.agentName = "demo-agent";
    mockLocation.search = "";
    mockLocation.hash = "";
  });

  it("keeps the query and the hash of the old URL", () => {
    mockLocation.search = "?x=1";
    mockLocation.hash = "#y";
    const { container } = render(() => <AgentLimitsRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate?.getAttribute("data-href")).toBe("/keys/demo-agent/guardrails?x=1#y");
  });

  it("redirects /limits to /guardrails for the current agent", () => {
    const { container } = render(() => <AgentLimitsRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate).not.toBeNull();
    expect(navigate?.getAttribute("data-href")).toBe("/keys/demo-agent/guardrails");
  });

  it("encodes agent names with special characters correctly", () => {
    mockParams.agentName = "my agent";
    const { container } = render(() => <AgentLimitsRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate?.getAttribute("data-href")).toBe("/keys/my%20agent/guardrails");
  });
});

describe("AgentMessagesRedirect", () => {
  beforeEach(() => {
    mockParams.agentName = "demo-agent";
  });

  it("redirects /keys/:name/messages to the key's Requests tab", () => {
    const { container } = render(() => <AgentMessagesRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate).not.toBeNull();
    expect(navigate?.getAttribute("data-href")).toBe("/keys/demo-agent/requests");
  });

  it("encodes agent names with special characters correctly", () => {
    mockParams.agentName = "my agent";
    const { container } = render(() => <AgentMessagesRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate?.getAttribute("data-href")).toBe("/keys/my%20agent/requests");
  });

  it("normalizes an already-encoded route param instead of double-encoding", () => {
    mockParams.agentName = "my%20agent";
    const { container } = render(() => <AgentMessagesRedirect />);
    const navigate = container.querySelector('[data-testid="navigate"]');
    expect(navigate?.getAttribute("data-href")).toBe("/keys/my%20agent/requests");
  });
});

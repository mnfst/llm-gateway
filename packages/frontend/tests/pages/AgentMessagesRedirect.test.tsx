import { describe, it, expect, vi } from "vitest";
import { render } from "@solidjs/testing-library";

let mockAgentName = "demo-agent";
let mockSearch = "";
vi.mock("@solidjs/router", () => ({
  useParams: () => ({ agentName: mockAgentName }),
  useLocation: () => ({ search: mockSearch }),
  Navigate: (props: any) => <div data-testid="navigate" data-href={props.href} />,
}));

import AgentMessagesRedirect from "../../src/pages/AgentMessagesRedirect.jsx";

describe("AgentMessagesRedirect", () => {
  it("redirects the former messages URL to the key's Requests tab", () => {
    mockAgentName = "demo-agent";
    mockSearch = "";
    const { getByTestId } = render(() => <AgentMessagesRedirect />);
    expect(getByTestId("navigate").getAttribute("data-href")).toBe("/keys/demo-agent/requests");
  });

  it("URL-encodes the agent name", () => {
    mockAgentName = "my agent/v2";
    mockSearch = "";
    const { getByTestId } = render(() => <AgentMessagesRedirect />);
    expect(getByTestId("navigate").getAttribute("data-href")).toBe(
      "/keys/my%20agent%2Fv2/requests",
    );
  });

  it("carries extra query params through (the ?request= drawer deep-link)", () => {
    mockAgentName = "demo-agent";
    mockSearch = "?request=msg-1";
    const { getByTestId } = render(() => <AgentMessagesRedirect />);
    expect(getByTestId("navigate").getAttribute("data-href")).toBe(
      "/keys/demo-agent/requests?request=msg-1",
    );
  });

  it("keeps a name with a malformed % instead of throwing", () => {
    mockAgentName = "100%";
    mockSearch = "";
    const { getByTestId } = render(() => <AgentMessagesRedirect />);
    expect(getByTestId("navigate").getAttribute("data-href")).toBe("/keys/100%25/requests");
  });
});

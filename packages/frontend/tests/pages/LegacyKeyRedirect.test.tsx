import { describe, it, expect } from "vitest";
import { render, fireEvent, waitFor, screen } from "@solidjs/testing-library";
import { A, MemoryRouter, Route, createMemoryHistory, useLocation } from "@solidjs/router";
import LegacyKeyRedirect from "../../src/pages/LegacyKeyRedirect";

const Here = () => {
  const location = useLocation();
  return <div data-testid="here">{location.pathname + location.search + location.hash}</div>;
};

const Start = () => (
  <>
    <A href="/harnesses/demo-agent/settings?x=1#y">to settings</A>
    <A href="/agents/demo-agent/routing">to routing</A>
    <A href="/harnesses/demo-agent/limits">to limits</A>
    <A href="/agents/demo-agent/messages?request=r1">to messages</A>
    <A href="/harnesses/demo-agent/messages">to harness messages</A>
    <A href="/harnesses">to list</A>
  </>
);

function mount(start: string) {
  const history = createMemoryHistory();
  history.set({ value: start });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/overview" component={Start} />
      <Route path={["/agents", "/harnesses"]} component={LegacyKeyRedirect} />
      <Route
        path={["/agents/:agentName/*rest", "/harnesses/:agentName/*rest"]}
        component={LegacyKeyRedirect}
      />
      <Route path="/keys/*rest" component={Here} />
      <Route path="/messages" component={Here} />
    </MemoryRouter>
  ));
  return history;
}

describe("LegacyKeyRedirect", () => {
  it.each([
    ["to settings", "/keys/demo-agent/settings?x=1#y"],
    ["to routing", "/keys/demo-agent/routing"],
    ["to limits", "/keys/demo-agent/guardrails"],
    ["to messages", "/keys/demo-agent/requests?request=r1"],
    ["to harness messages", "/keys/demo-agent/requests"],
    ["to list", "/keys"],
  ])("sends an in-app link %s to %s", async (link, expected) => {
    mount("/overview");
    fireEvent.click(screen.getByText(link));
    await waitFor(() => expect(screen.getByTestId("here").textContent).toBe(expected));
  });

  it("redirects a direct load of a legacy address", async () => {
    mount("/agents/demo-agent/routing");
    await waitFor(() =>
      expect(screen.getByTestId("here").textContent).toBe("/keys/demo-agent/routing"),
    );
  });
});

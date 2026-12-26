import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@solidjs/testing-library";

import OpenCodeSetup from "../../src/components/OpenCodeSetup";

const getAvailableModels = vi.hoisted(() => vi.fn());
vi.mock("../../src/services/api/routing.js", () => ({ getAvailableModels }));

const writeText = vi.fn().mockResolvedValue(undefined);

vi.stubGlobal("navigator", {
  clipboard: { writeText },
});

describe("OpenCodeSetup", () => {
  beforeEach(() => {
    writeText.mockClear();
  });

  it.each([
    { models: [], expectedDefault: "llama.cpp/inkling" },
    { models: [{ auth_type: "api_key" }], expectedDefault: "auto" },
  ])("copies the detected local model with $expectedDefault as the default", async ({
    models,
    expectedDefault,
  }) => {
    getAvailableModels.mockResolvedValue([
      {
        model_name: "custom:llama/inkling",
        auth_type: "local",
        public_model_id: "llama.cpp/inkling",
        runtime_context_window: 4096,
        display_name: "Inkling",
      },
      ...models,
    ]);
    const { container } = render(() => (
      <OpenCodeSetup
        agentName="coding"
        apiKey={null}
        keyPrefix={null}
        baseUrl="http://localhost:2099/v1"
      />
    ));
    await vi.waitFor(() =>
      expect(container.textContent).toContain('"context": 4096'),
    );
    const copyConfig = container.querySelector(
      '.setup-cli-block__actions [aria-label="Copy to clipboard"]',
    );
    expect(copyConfig).not.toBeNull();
    fireEvent.click(copyConfig!);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(getAvailableModels).toHaveBeenCalledWith("coding");
    const config = JSON.parse(writeText.mock.calls[0][0]);
    expect(config.model).toBe(`manifest/${expectedDefault}`);
    expect(config.provider.manifest.models["llama.cpp/inkling"].limit).toEqual({
      context: 4096,
      output: 1024,
    });
    if (expectedDefault === "auto") {
      expect(config.default_agent).toBeUndefined();
      fireEvent.click(screen.getByRole("button", { name: /^OpenCode model:/ }));
      fireEvent.click(screen.getByRole("option", { name: "Inkling" }));
      fireEvent.click(copyConfig!);
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    }
    const localConfig = JSON.parse(writeText.mock.calls.at(-1)![0]);
    expect(localConfig).toMatchObject({
      model: "manifest/llama.cpp/inkling",
      small_model: "manifest/llama.cpp/inkling",
      default_agent: "manifest-local",
      agent: {
        "manifest-local": {
          permission: { skill: "deny", task: "deny", todowrite: "deny", webfetch: "deny" },
        },
      },
    });
    expect(container.textContent).toContain("in your project");

    fireEvent.click(screen.getByRole("button", { name: /^OpenCode model:/ }));
    fireEvent.click(screen.getByRole("option", { name: "Manifest Auto" }));
    fireEvent.click(copyConfig!);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(expectedDefault === "auto" ? 3 : 2));
    const autoConfig = JSON.parse(writeText.mock.calls.at(-1)![0]);
    expect(autoConfig.model).toBe("manifest/auto");
    expect(autoConfig.default_agent).toBeUndefined();
    expect(autoConfig.small_model).toBeUndefined();
  });

  it("keeps the Auto setup available if the catalog request fails", async () => {
    getAvailableModels.mockRejectedValueOnce(new Error("Unavailable"));
    const { container } = render(() => (
      <OpenCodeSetup
        agentName="coding"
        apiKey={null}
        keyPrefix={null}
        baseUrl="http://localhost:2099/v1"
      />
    ));

    expect(screen.getByRole("status").textContent).toContain("Checking connected models");
    const copy = container.querySelector(
      '.setup-cli-block__actions [aria-label="Copy to clipboard"]',
    );
    expect(copy).not.toBeNull();
    fireEvent.click(copy!);
    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"model": "manifest/auto"')),
    );
    expect(screen.queryByRole("button", { name: /^OpenCode model:/ })).toBeNull();
  });

  it("renders a paste-ready opencode.json block with a placeholder when the full key is unavailable", async () => {
    const { container } = render(() => (
      <OpenCodeSetup
        apiKey={null}
        keyPrefix="mnfst_live"
        baseUrl="http://localhost:38240/v1"
      />
    ));

    expect(container.textContent).toContain("~/.config/opencode/opencode.json");
    expect(container.textContent).not.toContain("project root");
    expect(container.textContent).toContain('"baseURL": "http://localhost:38240/v1"');
    expect(container.textContent).toContain('"apiKey": "mnfst_YOUR_KEY"');
    expect(container.textContent).not.toContain('"apiKey": "mnfst_live..."');
    expect(container.textContent).toContain('"model": "manifest/auto"');
    expect(screen.queryByLabelText("Reveal API key")).toBeNull();

    const copyConfig = container.querySelector(
      '.setup-cli-block__actions [aria-label="Copy to clipboard"]',
    );
    expect(copyConfig).not.toBeNull();
    fireEvent.click(copyConfig!);
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"apiKey": "mnfst_YOUR_KEY"'));
    });
    expect(writeText).not.toHaveBeenCalledWith(expect.stringContaining("mnfst_live..."));
  });

  it("reveals and hides the full API key without changing the copy payload", async () => {
    const { container } = render(() => (
      <OpenCodeSetup
        apiKey="mnfst_secret"
        keyPrefix="mnfst_live"
        baseUrl="http://localhost:38240/v1"
      />
    ));

    expect(container.textContent).toContain('"apiKey": "mnfst_live..."');
    expect(container.textContent).not.toContain("mnfst_secret");

    fireEvent.click(screen.getByLabelText("Reveal API key"));
    expect(container.textContent).toContain('"apiKey": "mnfst_secret"');

    fireEvent.click(screen.getByLabelText("Hide API key"));
    expect(container.textContent).toContain('"apiKey": "mnfst_live..."');

    const copyFullConfig = container.querySelector(
      '.setup-cli-block__actions [aria-label="Copy to clipboard"]',
    );
    expect(copyFullConfig).not.toBeNull();
    fireEvent.click(copyFullConfig!);
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"apiKey": "mnfst_secret"'));
    });
  });
});

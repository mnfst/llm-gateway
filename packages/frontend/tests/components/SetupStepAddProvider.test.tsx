import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@solidjs/testing-library";

vi.stubGlobal("navigator", {
  clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
});

import SetupStepAddProvider from "../../src/components/SetupStepAddProvider";

describe("SetupStepAddProvider", () => {
  const defaultProps = {
    apiKey: null as string | null,
    keyPrefix: null as string | null,
    baseUrl: "http://localhost:3001/v1",
  };

  beforeEach(() => {
    localStorage.clear();
  });

  it("renders heading", () => {
    render(() => <SetupStepAddProvider {...defaultProps} />);
    expect(screen.getByText("Connect your platform to Manifest")).toBeDefined();
  });

  it("shows where to find the key configuration", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    expect(container.textContent).toContain("Point your platform at the Manifest endpoint");
  });

  it("renders Agents and Toolkits segmented tabs", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const segment = container.querySelector(".setup-segment");
    expect(segment).not.toBeNull();
    const buttons = segment!.querySelectorAll(".setup-segment__btn");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toBe("Agents");
    expect(buttons[1].textContent).toBe("Toolkits");
  });

  it("defaults to Agents tab", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const activeBtn = container.querySelector(".setup-segment__btn--active");
    expect(activeBtn).not.toBeNull();
    expect(activeBtn!.textContent).toBe("Agents");
  });

  it("shows OpenClaw, Hermes, Nanobot, Craft, Claude Code, OpenCode, and Codex tabs inside Agents", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const agentTabs = container.querySelectorAll(".panel__tab");
    expect(agentTabs).toHaveLength(7);
    expect(agentTabs[0].textContent).toContain("OpenClaw");
    expect(agentTabs[1].textContent).toContain("Hermes Agent");
    expect(agentTabs[2].textContent).toContain("Nanobot");
    expect(agentTabs[3].textContent).toContain("Craft Agent");
    expect(agentTabs[4].textContent).toContain("Claude Code");
    expect(agentTabs[5].textContent).toContain("OpenCode");
    expect(agentTabs[6].textContent).toContain("Codex");
  });

  it.each([
    ["Hermes", 1, ["Point Hermes at the Manifest endpoint"]],
    ["Nanobot", 2, ["~/.nanobot/config.json", "apiBase"]],
    ["Craft Agent", 3, ["Manifest provider preset", "mnfst_YOUR_KEY"]],
    ["Claude Code", 4, ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]],
    ["OpenCode", 5, ["~/.config/opencode/opencode.json", '"model": "manifest/auto"']],
    ["Codex", 6, ["~/.codex/config.toml", 'wire_api = "responses"', 'model_provider = "manifest"']],
  ])("shows %s setup when its tab is clicked", (_name, index, texts) => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    fireEvent.click(container.querySelectorAll(".panel__tab")[index]);
    for (const text of texts) expect(container.textContent).toContain(text);
  });

  it("defaults to OpenClaw agent tab", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const agentTabs = container.querySelectorAll(".panel__tab");
    expect(agentTabs[0].classList.contains("panel__tab--active")).toBe(true);
  });

  it("shows OpenClaw logo in agent tab", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const icon = container.querySelector(".panel__tab-icon");
    expect(icon).not.toBeNull();
    expect(icon!.getAttribute("src")).toBe("/icons/openclaw.svg");
  });

  it("shows Agents card when OpenClaw selected", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    expect(container.querySelector(".setup-agents-card")).not.toBeNull();
    expect(container.textContent).toContain("manifest/auto");
  });

  it("switches back to OpenClaw from Hermes Agent", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const agentTabs = container.querySelectorAll(".panel__tab");
    fireEvent.click(agentTabs[1]); // Hermes
    fireEvent.click(agentTabs[0]); // OpenClaw
    expect(container.textContent).toContain("manifest/auto");
    expect(container.textContent).not.toContain("Point Hermes at the Manifest endpoint");
  });

  it("reveals key in CLI commands when eye toggle clicked", () => {
    const { container } = render(() => (
      <SetupStepAddProvider {...defaultProps} apiKey="mnfst_secret" keyPrefix="mnfst_abc" />
    ));
    expect(container.textContent).toContain("mnfst_abc...");
    expect(container.textContent).not.toContain("mnfst_secret");
    fireEvent.click(container.querySelector('[aria-label="Reveal API key"]')!);
    expect(container.textContent).toContain("mnfst_secret");
  });

  it("shows toolkit tabs on Toolkits tab", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    fireEvent.click(container.querySelectorAll(".setup-segment__btn")[1]);
    const tabs = container.querySelectorAll(".panel__tab");
    expect(tabs).toHaveLength(5);
    expect(tabs[0].textContent).toContain("OpenAI SDK");
    expect(tabs[1].textContent).toContain("Anthropic SDK");
  });

  it("shows full API key on Toolkits tab when provided", () => {
    const { container } = render(() => (
      <SetupStepAddProvider {...defaultProps} apiKey="mnfst_test_key" />
    ));
    fireEvent.click(container.querySelectorAll(".setup-segment__btn")[1]);
    expect(container.textContent).toContain("mnfst_test_key");
  });

  it("has copy buttons", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const copyButtons = container.querySelectorAll(".modal-terminal__copy");
    expect(copyButtons.length).toBeGreaterThanOrEqual(1);
  });

  it("switches between tabs correctly", () => {
    const { container } = render(() => <SetupStepAddProvider {...defaultProps} />);
    const segmentBtns = container.querySelectorAll(".setup-segment__btn");
    expect(container.querySelector(".setup-agents-card")).not.toBeNull();
    fireEvent.click(segmentBtns[1]); // Toolkits
    expect(container.querySelector(".framework-snippets")).not.toBeNull();
    expect(container.querySelector(".setup-agents-card")).toBeNull();
    fireEvent.click(segmentBtns[0]); // Agents
    expect(container.querySelector(".setup-agents-card")).not.toBeNull();
    expect(container.querySelector(".framework-snippets")).toBeNull();
  });

  describe("platform-filtered mode", () => {
    it.each([
      ["openclaw", "Connect OpenClaw to Manifest", ["Register Manifest in your OpenClaw config"]],
      ["hermes", "Connect Hermes to Manifest", ["Point Hermes at the Manifest endpoint"]],
      ["nanobot", "Connect Nanobot to Manifest", ["~/.nanobot/config.json", "apiBase"]],
      ["craft", "Connect Craft to Manifest", ["Manifest provider preset", "mnfst_YOUR_KEY"]],
      [
        "claude-code",
        "Connect Claude Code to Manifest",
        ["~/.claude/settings.json", "ANTHROPIC_BASE_URL"],
      ],
      [
        "opencode",
        "Connect OpenCode to Manifest",
        ["~/.config/opencode/opencode.json", '"model": "manifest/auto"'],
      ],
      ["codex", "Connect Codex to Manifest", ["~/.codex/config.toml", 'wire_api = "responses"']],
    ])("shows only the %s setup when it is the platform", (platform, heading, texts) => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform={platform} />
      ));
      expect(screen.getByText(heading)).toBeDefined();
      for (const text of texts) expect(container.textContent).toContain(text);
      expect(container.querySelector('[aria-label="Setup method"]')).toBeNull();
    });

    it("shows n8n setup guidance with docs and credential values", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="n8n" keyPrefix="mnfst_abc" />
      ));
      expect(screen.getByText("Connect n8n to Manifest")).toBeDefined();
      expect(container.textContent).toContain("n8n-nodes-manifest");
      expect(container.textContent).toContain("Manifest Chat Model node");
      expect(container.textContent).toContain("Create or select Manifest credentials");
      expect(container.textContent).toContain("set the node model to auto");
      expect(container.textContent).toContain("http://localhost:3001");
      expect(container.textContent).not.toContain("http://localhost:3001/v1");
      expect(container.textContent).toContain("mnfst_abc...");
      expect(container.textContent).toContain("auto");
      expect(container.textContent).not.toContain("not bundled");
      const docsLink = container.querySelector(
        'a[href="https://docs.n8n.io/integrations/community-nodes/installation-and-management/"]',
      );
      expect(docsLink).not.toBeNull();
      expect(docsLink!.textContent).toContain("n8n community node installation docs");
      expect(
        container.querySelector('a[href="https://www.npmjs.com/package/n8n-nodes-manifest"]'),
      ).not.toBeNull();
      expect(container.querySelector('[aria-label="Setup method"]')).toBeNull();
    });

    it("reveals and hides the n8n API key", () => {
      render(() => (
        <SetupStepAddProvider
          {...defaultProps}
          platform="n8n"
          apiKey="mnfst_secret"
          keyPrefix="mnfst_sec"
        />
      ));

      expect(screen.queryByText("mnfst_secret")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Reveal API key" }));
      expect(screen.getByText("mnfst_secret")).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Hide API key" }));
      expect(screen.queryByText("mnfst_secret")).toBeNull();
    });

    it("shows OpenAI SDK snippet when platform is openai-sdk", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="openai-sdk" />
      ));
      expect(container.querySelector(".framework-snippets")).not.toBeNull();
      expect(container.querySelector('[aria-label="Setup method"]')).toBeNull();
      // Should show OpenAI-specific code
      expect(container.textContent).toContain("OpenAI");
      expect(container.textContent).toContain("client.responses.create");
      expect(container.textContent).not.toContain("chat.completions.create");
    });

    it("shows Vercel AI SDK snippet when platform is vercel-ai-sdk", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="vercel-ai-sdk" />
      ));
      expect(container.querySelector(".framework-snippets")).not.toBeNull();
      // Should show Vercel-specific code
      expect(container.textContent).toContain("ai");
    });

    it("shows LangChain snippet when platform is langchain", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="langchain" />
      ));
      expect(container.querySelector(".framework-snippets")).not.toBeNull();
      // Should show LangChain-specific code
      expect(container.textContent).toContain("ChatOpenAI");
    });

    it("shows cURL snippet when platform is curl", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="curl" />
      ));
      expect(container.querySelector(".framework-snippets")).not.toBeNull();
      expect(container.textContent).toContain("curl");
    });

    it("shows cURL snippet when platform is other", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="other" />
      ));
      expect(container.querySelector(".framework-snippets")).not.toBeNull();
      expect(container.textContent).toContain("curl");
      // No top-level Agents/Toolkits tabs
      expect(container.querySelector('[aria-label="Setup method"]')).toBeNull();
    });

    it("hides SDK tabs when platform is a specific toolkit", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="openai-sdk" />
      ));
      // Should not show the SDK toolkit tab bar
      const panelTabs = container.querySelectorAll('.panel__tab');
      expect(panelTabs).toHaveLength(0);
    });

    it("shows full tabbed UI when platform is null", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform={null} />
      ));
      expect(container.querySelector(".setup-segment")).not.toBeNull();
    });

    it("does not show description text in filtered mode", () => {
      const { container } = render(() => (
        <SetupStepAddProvider {...defaultProps} platform="openclaw" />
      ));
      expect(container.textContent).not.toContain("Point your platform at the Manifest endpoint");
    });
  });
});

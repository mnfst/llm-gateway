import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@solidjs/testing-library";

let mockAgentName = "test-agent";
const mockNavigate = vi.fn();
vi.mock("@solidjs/router", async () => {
  // A route tick makes the param reactive, so a test can switch keys in place
  // like the router does when another key's settings open in-app.
  const { createSignal } = await import("solid-js");
  const [routeTick, setRouteTick] = createSignal(0);
  (globalThis as any).__switchKey = (name: string) => {
    mockAgentName = name;
    setRouteTick((n) => n + 1);
  };
  return {
  useParams: () => ({
    get agentName() {
      routeTick();
      return mockAgentName;
    },
  }),
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: `/keys/${mockAgentName}/settings`, state: null }),
  useSearchParams: () => [{}],
  };
});

vi.mock("@solidjs/meta", () => ({
  Title: (props: any) => <title>{props.children}</title>,
  Meta: (props: any) => <meta name={props.name ?? ""} content={props.content ?? ""} />,
}));

const mockGetAgentKey = vi.fn();
const mockGetAgentInfo = vi.fn();
const mockDeleteAgent = vi.fn();
const mockRenameAgent = vi.fn();
const mockRotateAgentKey = vi.fn();
const mockUpdateAgent = vi.fn();
const mockGetAutofix = vi.fn(() => Promise.resolve({ enabled: false }));
const mockUpdateAutofix = vi.fn(() => Promise.resolve({ enabled: false }));
const mockGetRecording = vi.fn(() => Promise.resolve({ enabled: false }));
const mockUpdateRecording = vi.fn(() => Promise.resolve({ enabled: false }));
vi.mock("../../src/services/api.js", () => ({
  getAgentKey: (...args: unknown[]) => mockGetAgentKey(...args),
  getAgentInfo: (...args: unknown[]) => mockGetAgentInfo(...args),
  deleteAgent: (...args: unknown[]) => mockDeleteAgent(...args),
  renameAgent: (...args: unknown[]) => mockRenameAgent(...args),
  rotateAgentKey: (...args: unknown[]) => mockRotateAgentKey(...args),
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
  getAutofix: (...args: unknown[]) => mockGetAutofix(...args),
  updateAutofix: (...args: unknown[]) => mockUpdateAutofix(...args),
  getRecording: (...args: unknown[]) => mockGetRecording(...args),
  updateRecording: (...args: unknown[]) => mockUpdateRecording(...args),
}));

vi.mock("../../src/services/toast-store.js", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock("../../src/components/ErrorState.jsx", () => ({
  default: (props: any) => (
    <div data-testid="error-state" data-error={String(props.error ?? "")}>
      {props.title ?? "Something went wrong"}
    </div>
  ),
}));

vi.mock("../../src/components/CopyButton.jsx", () => ({
  default: () => <button>Copy</button>,
}));

// The Connect a platform block has its own tests (ConnectPlatformBlock.test.tsx). The
// stub shows what Settings hands it.
let mockSetupThrows = false;
vi.mock("../../src/components/ConnectPlatformBlock.jsx", () => ({
  default: (props: any) => {
    if (mockSetupThrows) throw new Error("render crash");
    return (
      <div
        data-testid="connect-platform"
        data-agent={props.agentName}
        data-key={props.apiKey ?? ""}
        data-platform={props.platform ?? ""}
        data-hide={String(!!props.hideSecret)}
        data-prefix={props.keyPrefix ?? ""}
        data-variant={props.variant ?? ""}
      />
    );
  },
}));

const mockMarkAgentCreated = vi.fn();
vi.mock("../../src/services/recent-agents.js", () => ({
  markAgentCreated: (...args: unknown[]) => mockMarkAgentCreated(...args),
}));

// The Tags section has its own tests (SettingsTagsSection.test.tsx). The
// stub shows what Settings hands it.
vi.mock("../../src/pages/SettingsTagsSection.jsx", () => ({
  default: (props: {
    agentName: () => string;
    tags: () => Record<string, string> | undefined;
    loaded: () => boolean;
    onSaved: () => unknown;
    onDirtyChange: (dirty: boolean) => void;
    platform: () => string | null;
    onPlatformSaved: (platform: string) => unknown;
  }) => (
    <div
      data-testid="tags-section"
      data-agent={props.agentName()}
      data-loaded={String(props.loaded())}
      data-tags={JSON.stringify(props.tags() ?? null)}
      data-platform={props.platform() ?? ""}
    >
      <button data-testid="tool-saved" onClick={() => props.onPlatformSaved("claude-code")} />
      <button data-testid="tags-saved" onClick={() => props.onSaved()} />
      <button data-testid="tags-dirty" onClick={() => props.onDirtyChange(true)} />
      <button data-testid="tags-clean" onClick={() => props.onDirtyChange(false)} />
    </div>
  ),
}));

vi.mock("manifest-shared", () => ({
  AGENT_CATEGORIES: ["personal", "app", "coding"],
  platformIcon: (plat: string | null, cat: string | null) => {
    if (!plat) return undefined;
    if (plat === "other") return cat === "personal" ? "/icons/other-agent.svg" : "/icons/other.svg";
    const icons: Record<string, string> = {
      openclaw: "/icons/openclaw.png",
      hermes: "/icons/hermes.png",
      "openai-sdk": "/icons/providers/openai.svg",
      "vercel-ai-sdk": "/icons/vercel.svg",
      langchain: "/icons/langchain.svg",
      "claude-code": "/icons/providers/claude-code.svg",
    };
    return icons[plat];
  },
  CATEGORY_LABELS: {
    personal: "AI agent",
    app: "App AI SDK",
    coding: "Coding Assistant",
  },
  PLATFORM_LABELS: {
    openclaw: "OpenClaw",
    hermes: "Hermes Agent",
    "openai-sdk": "OpenAI SDK",
    "vercel-ai-sdk": "Vercel AI SDK",
    langchain: "LangChain",
    curl: "cURL",
    "claude-code": "Claude Code",
    other: "Other",
  },
  PLATFORMS_BY_CATEGORY: {
    personal: ["openclaw", "hermes", "other"],
    app: ["openai-sdk", "vercel-ai-sdk", "langchain", "other"],
    coding: ["claude-code", "other"],
  },
  PLATFORM_ICONS: {
    openclaw: "/icons/openclaw.png",
    hermes: "/icons/hermes.png",
    "openai-sdk": "/icons/providers/openai.svg",
    "vercel-ai-sdk": "/icons/vercel.svg",
    langchain: "/icons/langchain.svg",
    "claude-code": "/icons/providers/claude-code.svg",
  },
}));

// agentPing is the SSE signal of a key changed elsewhere; a test can bump it.
vi.mock("../../src/services/sse.js", async () => {
  const { createSignal } = await import("solid-js");
  const [agentPing, setAgentPing] = createSignal(0);
  (globalThis as any).__pingAgents = () => setAgentPing((n) => n + 1);
  return { agentPing };
});

vi.mock("../../src/services/agent-platform-store.js", () => ({
  setAgentPlatform: vi.fn(),
}));

import Settings from "../../src/pages/Settings";

describe("Settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAgentName = "test-agent";
    mockSetupThrows = false;
    mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc" });
    mockGetAgentInfo.mockResolvedValue({ agent_name: "test-agent", agent_category: "personal", agent_platform: "openclaw" });
    mockDeleteAgent.mockResolvedValue(undefined);
    mockRenameAgent.mockResolvedValue({ renamed: true, name: "new-name" });
    mockRotateAgentKey.mockResolvedValue({ apiKey: "new-key" });
    mockUpdateAgent.mockResolvedValue({});
  });

  it("does not render a duplicate page heading", () => {
    const { container } = render(() => <Settings />);
    expect(container.querySelector("h1")).toBeNull();
  });

  it("renders agent name input with value", () => {
    render(() => <Settings />);
    const input = screen.getByLabelText("Key name") as HTMLInputElement;
    expect(input.value).toBe("test-agent");
  });

  it("renders Secret section", () => {
    render(() => <Settings />);
    expect(screen.getByText("Key secret")).toBeDefined();
  });

  it("renders Danger zone", () => {
    render(() => <Settings />);
    expect(screen.getByText("Danger zone")).toBeDefined();
  });

  it("renders Delete key button", () => {
    render(() => <Settings />);
    expect(screen.getByText("Delete key")).toBeDefined();
  });

  it("shows key prefix after loading", async () => {
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("mnfst_abc");
    });
  });

  it("shows reveal button when API returns full key", async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc", apiKey: "mnfst_full_key_123" });
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Reveal API key"]')).not.toBeNull();
    });
  });

  it("reveals full key when reveal button is clicked", async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc", apiKey: "mnfst_full_key_123" });
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Reveal API key"]')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[aria-label="Reveal API key"]')!);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("mnfst_full_key_123");
    });
  });

  it("hides full key when hide button is clicked", async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc", apiKey: "mnfst_full_key_123" });
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Reveal API key"]')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[aria-label="Reveal API key"]')!);
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Hide API key"]')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[aria-label="Hide API key"]')!);
    await vi.waitFor(() => {
      expect(container.textContent).not.toContain("mnfst_full_key_123");
    });
  });

  it("opens delete modal on Delete key click", () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    expect(container.textContent).toContain("Delete test-agent");
  });

  it("has rotate key button", () => {
    const { container } = render(() => <Settings />);
    const rotateBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Rotate secret"),
    );
    expect(rotateBtn).not.toBeUndefined();
  });

  it("save button is disabled when agent name unchanged", () => {
    const { container } = render(() => <Settings />);
    const saveBtns = Array.from(container.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "Save",
    );
    const saveBtn = saveBtns[0] as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
  });

  it("save button enables when agent name changes", () => {
    render(() => <Settings />);
    const input = screen.getByLabelText("Key name") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "new-name" } });
    const saveBtn = screen.getByText("Save") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
  });

  it("clicking Save calls renameAgent API then reloads", async () => {
    const replaceFn = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", { value: { ...originalLocation, replace: replaceFn }, writable: true, configurable: true });
    render(() => <Settings />);
    fireEvent.input(screen.getByLabelText("Key name"), { target: { value: "new-name" } });
    fireEvent.click(screen.getByText("Save"));
    await vi.waitFor(() => { expect(mockRenameAgent).toHaveBeenCalledWith("test-agent", "new-name"); });
    await vi.waitFor(() => { expect(replaceFn).toHaveBeenCalledWith("/keys/new-name/settings"); });
    Object.defineProperty(window, "location", { value: originalLocation, writable: true, configurable: true });
  });

  it("resets name on rename error", async () => {
    mockRenameAgent.mockRejectedValueOnce(new Error("Conflict"));
    render(() => <Settings />);
    const input = screen.getByLabelText("Key name") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "bad-name" } });
    fireEvent.click(screen.getByText("Save"));
    await vi.waitFor(() => { expect(input.value).toBe("test-agent"); });
  });

  it("clicking Rotate secret calls rotateAgentKey", async () => {
    mockRotateAgentKey.mockResolvedValue({ apiKey: "mnfst_new_rotated_key" });
    const { container } = render(() => <Settings />);
    const rotateBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Rotate secret"))!;
    fireEvent.click(rotateBtn);
    await vi.waitFor(() => { expect(mockRotateAgentKey).toHaveBeenCalledWith("test-agent"); });
  });

  it("auto-reveals key after successful rotation", async () => {
    mockRotateAgentKey.mockResolvedValue({ apiKey: "mnfst_new_rotated_key" });
    const { container } = render(() => <Settings />);
    const rotateBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Rotate secret"))!;
    fireEvent.click(rotateBtn);
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Hide API key"]')).not.toBeNull();
      expect(container.textContent).toContain("mnfst_new_rotated_key");
    });
  });

  it("closes delete modal on Escape key", () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    fireEvent.keyDown(container.querySelector(".modal-overlay")!, { key: "Escape" });
    expect(container.querySelector(".modal-overlay")).toBeNull();
  });

  it("delete button is disabled until name matches", () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    const deleteBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Delete this key")) as HTMLButtonElement;
    expect(deleteBtn.disabled).toBe(true);
  });

  it("calls deleteAgent when confirmed", async () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    fireEvent.input(container.querySelector('.modal-overlay input[type="text"]')!, { target: { value: "test-agent" } });
    const deleteBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Delete this key"))!;
    fireEvent.click(deleteBtn);
    await vi.waitFor(() => { expect(mockDeleteAgent).toHaveBeenCalledWith("test-agent"); });
  });

  it("shows settings description without duplicating the agent heading", () => {
    const { container } = render(() => <Settings />);
    expect(container.textContent).toContain("Rename your key");
  });

  it("handles rotate key error gracefully", async () => {
    mockRotateAgentKey.mockRejectedValue(new Error("Rotate failed"));
    const { container } = render(() => <Settings />);
    const rotateBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Rotate secret"))!;
    fireEvent.click(rotateBtn);
    await vi.waitFor(() => { expect(mockRotateAgentKey).toHaveBeenCalled(); });
  });

  it("handles delete agent error gracefully", async () => {
    mockDeleteAgent.mockRejectedValue(new Error("Delete failed"));
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    fireEvent.input(container.querySelector('.modal-overlay input[type="text"]')!, { target: { value: "test-agent" } });
    const deleteBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Delete this key"))!;
    fireEvent.click(deleteBtn);
    await vi.waitFor(() => { expect(mockDeleteAgent).toHaveBeenCalled(); });
  });

  it("shows ErrorBoundary fallback when child crashes", async () => {
    mockSetupThrows = true;
    const suppress = (e: ErrorEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener("error", suppress, true);
    try {
      const { container } = render(() => <Settings />);
      await vi.waitFor(() => { expect(container.textContent).toContain("Something went wrong"); });
    } finally {
      window.removeEventListener("error", suppress, true);
      mockSetupThrows = false;
    }
  });

  it("closes delete modal when clicking overlay", () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    const overlay = container.querySelector(".modal-overlay")!;
    // Click on the overlay itself (not the modal card inside)
    fireEvent.click(overlay);
    expect(container.querySelector(".modal-overlay")).toBeNull();
  });

  it("closes delete modal when clicking close button", () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    const closeBtn = container.querySelector('[aria-label="Close"]');
    expect(closeBtn).not.toBeNull();
    fireEvent.click(closeBtn!);
    expect(container.querySelector(".modal-overlay")).toBeNull();
  });

  it("shows error banner when API key fetch fails", async () => {
    mockGetAgentKey.mockRejectedValue(new Error("key fetch failed"));
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Could not load your secret");
    });
  });

  it("shows fallback key display when no full key available", async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_xyz" });
    const { container } = render(() => <Settings />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("mnfst_xyz...");
    });
  });

  it("submits delete via Enter key on confirm input", async () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    const input = container.querySelector('.modal-overlay input[type="text"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "test-agent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => { expect(mockDeleteAgent).toHaveBeenCalledWith("test-agent"); });
  });

  it("does not delete via Enter when name does not match", async () => {
    const { container } = render(() => <Settings />);
    fireEvent.click(screen.getByText("Delete key"));
    const input = container.querySelector('.modal-overlay input[type="text"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "wrong-name" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockDeleteAgent).not.toHaveBeenCalled();
  });


  describe("Tags section", () => {
    it("hands the key's tags to the Tags section once the details load", async () => {
      mockGetAgentInfo.mockResolvedValue({
        agent_name: "test-agent",
        agent_category: "personal",
        agent_platform: "openclaw",
        tags: { project: "weflayr" },
      });
      render(() => <Settings />);
      const section = screen.getByTestId("tags-section");
      expect(section.getAttribute("data-agent")).toBe("test-agent");
      await vi.waitFor(() => expect(section.getAttribute("data-loaded")).toBe("true"));
      expect(section.getAttribute("data-tags")).toBe(JSON.stringify({ project: "weflayr" }));
    });

    it("keeps the Tags section loading while the details belong to another key", async () => {
      // In-app navigation between two keys' settings: the resource still holds
      // the previous key until the new one answers.
      mockGetAgentInfo.mockResolvedValue({
        agent_name: "previous-key",
        agent_category: "personal",
        agent_platform: "openclaw",
        tags: { team: "other" },
      });
      render(() => <Settings />);
      await vi.waitFor(() => expect(mockGetAgentInfo).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.getByTestId("tags-section").getAttribute("data-loaded")).toBe("false");
    });

    it("resets the key name field when another key's settings open in-app", async () => {
      render(() => <Settings />);
      const input = (await screen.findByDisplayValue("test-agent")) as HTMLInputElement;
      (globalThis as any).__switchKey("other-key");
      await vi.waitFor(() => expect(input.value).toBe("other-key"));
      (globalThis as any).__switchKey("test-agent");
    });

    it("hands Connect a platform the secret prefix and the settings layout", async () => {
      mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc123" });
      render(() => <Settings />);
      const block = await screen.findByTestId("connect-platform");
      await vi.waitFor(() => expect(block.getAttribute("data-prefix")).toBe("mnfst_abc123"));
      expect(block.getAttribute("data-variant")).toBe("settings");
    });

    it("forgets the previous key's unsaved tag edits when another key opens in-app", async () => {
      render(() => <Settings />);
      fireEvent.click(screen.getByTestId("tags-dirty"));
      (globalThis as any).__switchKey("other-key");
      const input = (await screen.findByDisplayValue("other-key")) as HTMLInputElement;
      fireEvent.input(input, { target: { value: "renamed" } });
      expect((screen.getByText("Save") as HTMLButtonElement).disabled).toBe(false);
      (globalThis as any).__switchKey("test-agent");
    });

    it("blocks a rename while the tags hold unsaved edits, and says why", () => {
      render(() => <Settings />);
      fireEvent.click(screen.getByTestId("tags-dirty"));
      const saveBtn = screen.getByText("Save") as HTMLButtonElement;
      expect(screen.queryByText("Save or discard your tag changes first.")).toBeNull();
      fireEvent.input(screen.getByLabelText("Key name"), { target: { value: "new-name" } });
      expect(saveBtn.disabled).toBe(true);
      const hint = screen.getByText("Save or discard your tag changes first.");
      expect(saveBtn.getAttribute("aria-describedby")).toBe(hint.id);
      fireEvent.click(saveBtn);
      expect(mockRenameAgent).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("tags-clean"));
      expect(saveBtn.disabled).toBe(false);
      expect(saveBtn.getAttribute("aria-describedby")).toBeNull();
      expect(screen.queryByText("Save or discard your tag changes first.")).toBeNull();
    });

    it("reloads the key's details after the tags are saved", async () => {
      render(() => <Settings />);
      await vi.waitFor(() =>
        expect(screen.getByTestId("tags-section").getAttribute("data-loaded")).toBe("true"),
      );
      const calls = mockGetAgentInfo.mock.calls.length;
      fireEvent.click(screen.getByTestId("tags-saved"));
      await vi.waitFor(() => expect(mockGetAgentInfo.mock.calls.length).toBeGreaterThan(calls));
    });
  });

  describe("Connect a platform", () => {
    it("shows the block below the secret with the key's tool, its secret hidden", async () => {
      mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_abc", apiKey: "mnfst_full_key_123" });
      render(() => <Settings />);
      const block = await screen.findByTestId("connect-platform");
      await vi.waitFor(() => expect(block.getAttribute("data-key")).toBe("mnfst_full_key_123"));
      expect(block.getAttribute("data-agent")).toBe("test-agent");
      expect(block.getAttribute("data-platform")).toBe("openclaw");
      expect(block.getAttribute("data-hide")).toBe("true");
      expect(screen.getByText("Key secret").compareDocumentPosition(block)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });

    it("hands a key with no tool and no readable secret over as such", async () => {
      mockGetAgentInfo.mockResolvedValue({ agent_name: "test-agent", agent_platform: null });
      render(() => <Settings />);
      const block = await screen.findByTestId("connect-platform");
      expect(block.getAttribute("data-platform")).toBe("");
      expect(block.getAttribute("data-key")).toBe("");
    });

    it("hands over the rotated secret", async () => {
      mockRotateAgentKey.mockResolvedValue({ apiKey: "mnfst_new_rotated_key" });
      const { container } = render(() => <Settings />);
      await screen.findByTestId("connect-platform");
      const rotateBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Rotate secret"),
      )!;
      fireEvent.click(rotateBtn);
      await vi.waitFor(() =>
        expect(screen.getByTestId("connect-platform").getAttribute("data-key")).toBe(
          "mnfst_new_rotated_key",
        ),
      );
    });

    it("reloads the key's details once a platform is saved in the Tags section", async () => {
      render(() => <Settings />);
      await screen.findByTestId("connect-platform");
      // The section and the instructions block read the same saved platform.
      expect(screen.getByTestId("tags-section").getAttribute("data-platform")).toBe(
        screen.getByTestId("connect-platform").getAttribute("data-platform"),
      );
      const calls = mockGetAgentInfo.mock.calls.length;
      fireEvent.click(screen.getByTestId("tool-saved"));
      await vi.waitFor(() => expect(mockGetAgentInfo.mock.calls.length).toBeGreaterThan(calls));
    });
  });

  describe("another key, or the same key changed elsewhere", () => {
    const rotateButton = (container: HTMLElement) =>
      Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Rotate secret"),
      )!;

    it("reloads the key's details when the key changes elsewhere", async () => {
      render(() => <Settings />);
      await vi.waitFor(() =>
        expect(screen.getByTestId("tags-section").getAttribute("data-loaded")).toBe("true"),
      );
      const calls = mockGetAgentInfo.mock.calls.length;
      (globalThis as any).__pingAgents();
      await vi.waitFor(() => expect(mockGetAgentInfo.mock.calls.length).toBeGreaterThan(calls));
      expect(mockGetAgentInfo).toHaveBeenLastCalledWith("test-agent");
    });

    it("shows nothing of the previous key's secret while the next key loads", async () => {
      mockGetAgentKey.mockResolvedValue({ keyPrefix: "mnfst_aaa", apiKey: "mnfst_secret_a" });
      const { container } = render(() => <Settings />);
      fireEvent.click(rotateButton(container));
      await vi.waitFor(() => expect(container.textContent).toContain("new-key"));
      expect(container.querySelector('[aria-label="Hide API key"]')).not.toBeNull();

      mockGetAgentKey.mockReturnValue(new Promise(() => {}));
      mockGetAgentInfo.mockReturnValue(new Promise(() => {}));
      (globalThis as any).__switchKey("other-key");
      await vi.waitFor(() => expect(container.textContent).not.toContain("new-key"));
      expect(container.textContent).not.toContain("mnfst_aaa");
      expect(container.textContent).not.toContain("mnfst_secret_a");
      expect(container.querySelector('[aria-label="Reveal API key"]')).toBeNull();
      expect(container.querySelector('[aria-label="Hide API key"]')).toBeNull();
      expect(screen.queryByTestId("connect-platform")).toBeNull();
      (globalThis as any).__switchKey("test-agent");
    });

    it("ignores a rotation answer for a key the user already left", async () => {
      let answer: (value: unknown) => void = () => {};
      mockRotateAgentKey.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const { container } = render(() => <Settings />);
      fireEvent.click(rotateButton(container));
      await vi.waitFor(() => expect(mockRotateAgentKey).toHaveBeenCalledWith("test-agent"));
      (globalThis as any).__switchKey("other-key");
      answer({ apiKey: "mnfst_rotated_for_test_agent" });
      await vi.waitFor(() => expect(container.querySelector(".spinner")).toBeNull());
      expect(container.textContent).not.toContain("mnfst_rotated_for_test_agent");
      (globalThis as any).__switchKey("test-agent");
    });

    it("closes the delete dialog when another key opens", async () => {
      const { container } = render(() => <Settings />);
      fireEvent.click(screen.getByText("Delete key"));
      fireEvent.input(container.querySelector("#delete-confirm-input")!, {
        target: { value: "test-agent" },
      });
      (globalThis as any).__switchKey("other-key");
      await vi.waitFor(() => expect(container.querySelector(".modal-overlay")).toBeNull());
      fireEvent.click(screen.getByText("Delete key"));
      expect((container.querySelector("#delete-confirm-input") as HTMLInputElement).value).toBe("");
      (globalThis as any).__switchKey("test-agent");
    });
  });
});

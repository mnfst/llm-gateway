import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@solidjs/testing-library";

vi.mock("../../src/services/api.js", () => ({
  setEmailProvider: vi.fn(),
  testEmailProvider: vi.fn(),
  testSavedEmailProvider: vi.fn(),
}));

vi.mock("../../src/services/auth-client.js", () => ({
  authClient: {
    useSession: () => () => ({
      data: { user: { email: "user@test.com" } },
      isPending: false,
    }),
  },
}));

vi.mock("../../src/services/toast-store.js", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import EmailProviderSetup from "../../src/components/EmailProviderSetup";

describe("EmailProviderSetup", () => {
  const onConfigured = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["Resend", "Mailgun", "SendGrid"])("opens the modal with %s selected", async (name) => {
    render(() => <EmailProviderSetup onConfigured={onConfigured} />);
    fireEvent.click(screen.getByText(name));
    await vi.waitFor(() => {
      expect(document.querySelector(".modal-overlay")).not.toBeNull();
    });
    expect(document.querySelector(".provider-modal-option--active")?.textContent).toContain(name);
  });

  it("calls onConfigured when email provider is saved successfully", async () => {
    const { testEmailProvider, setEmailProvider } = await import("../../src/services/api.js");
    (testEmailProvider as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true });
    (setEmailProvider as ReturnType<typeof vi.fn>).mockResolvedValue({});
    render(() => <EmailProviderSetup onConfigured={onConfigured} />);
    // Open Resend modal
    fireEvent.click(screen.getByText("Resend"));
    await vi.waitFor(() => {
      expect(document.querySelector(".modal-overlay")).not.toBeNull();
    });
    // Enter API key
    const keyInput = document.querySelector('input[autocomplete="off"]')!;
    fireEvent.input(keyInput, { target: { value: "re_testkey12345" } });
    // Click Test & Save
    const saveBtn = document.querySelector(".btn--primary")!;
    fireEvent.click(saveBtn);
    await vi.waitFor(() => {
      expect(onConfigured).toHaveBeenCalled();
    });
  });
});

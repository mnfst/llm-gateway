import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@solidjs/testing-library";
import LimitRuleModal from "../../src/components/LimitRuleModal";

describe("LimitRuleModal", () => {
  let mockOnClose: ReturnType<typeof vi.fn>;
  let mockOnSave: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockOnClose = vi.fn();
    mockOnSave = vi.fn();
  });

  // Portal renders in document.body, so use document.querySelector for DOM queries
  const q = (sel: string) => document.querySelector(sel);
  const qa = (sel: string) => document.querySelectorAll(sel);

  it("renders nothing when closed", () => {
    render(() => (
      <LimitRuleModal open={false} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    expect(q(".modal-overlay")).toBeNull();
  });

  it("renders modal when open", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("You'll receive an email alert when usage exceeds the threshold.")).toBeDefined();
  });

  it("shows description text", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    expect(screen.getByText("You'll receive an email alert when usage exceeds the threshold.")).toBeDefined();
  });

  it("renders the Alert and Block choice", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    expect(screen.getByText("When the limit is reached")).toBeDefined();
    expect(screen.getByText("Alert")).toBeDefined();
    expect(screen.getByText("Block")).toBeDefined();
    const block = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    expect(block).not.toBeNull();
    expect(block.checked).toBe(false);
  });

  it("defaults to notify action (Alert selected)", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const alert = q('input[name="limit-action"][value="notify"]') as HTMLInputElement;
    const block = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    expect(alert.checked).toBe(true);
    expect(block.checked).toBe(false);
  });

  it("sets action to both when Block is chosen", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const toggle = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "10" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    expect(mockOnSave).toHaveBeenCalledWith({
      metric_type: "tokens",
      threshold: 10,
      period: "day",
      action: "both",
    });
  });

  it("renders metric select with Tokens and Cost options", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const selects = qa("select");
    const metricSelect = selects[0] as HTMLSelectElement;
    expect(metricSelect.options.length).toBe(2);
    expect(metricSelect.options[0].text).toBe("Tokens");
    expect(metricSelect.options[1].text).toBe("Cost (USD)");
  });

  it("renders period select with four options", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const selects = qa("select");
    const periodSelect = selects[1] as HTMLSelectElement;
    expect(periodSelect.options.length).toBe(4);
  });

  it("disables Create rule button when threshold is empty", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const btn = q(".btn--primary") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("enables Create rule button when threshold is valid", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "50000" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
  });

  it("calls onSave with notify action when block toggle is off", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "50000" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    expect(mockOnSave).toHaveBeenCalledWith({
      metric_type: "tokens",
      threshold: 50000,
      period: "day",
      action: "notify",
    });
  });

  it("does not call onSave when threshold is zero", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "0" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    expect(mockOnSave).not.toHaveBeenCalled();
  });

  it("does not call onSave when threshold is NaN", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "abc" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    expect(mockOnSave).not.toHaveBeenCalled();
  });

  it("resets form after save", async () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "50000" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    // After async save resolves, threshold should be reset
    await vi.waitFor(() => {
      expect(input.value).toBe("");
    });
  });

  it("keeps the form as typed when the save fails", async () => {
    const failingSave = vi.fn().mockResolvedValue(false);
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={failingSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "50000" } });
    fireEvent.click(q(".btn--primary") as HTMLButtonElement);

    await vi.waitFor(() => expect(failingSave).toHaveBeenCalled());
    await Promise.resolve();
    expect(input.value).toBe("50000");
    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it("calls onClose and resets form when overlay is clicked", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const overlay = q(".modal-overlay");
    fireEvent.click(overlay!);

    expect(mockOnClose).toHaveBeenCalled();
  });

  it("does not close when clicking inside the modal card", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const card = screen.getByRole("dialog");
    fireEvent.click(card);

    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it("changes placeholder based on metric type", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    expect(input.placeholder).toBe("e.g. 50000");

    const selects = qa("select");
    fireEvent.change(selects[0], { target: { value: "cost" } });
    expect(input.placeholder).toBe("e.g. 10.00");
  });

  it("changes step based on metric type", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    expect(input.step).toBe("1"); // tokens

    const selects = qa("select");
    fireEvent.change(selects[0], { target: { value: "cost" } });
    expect(input.step).toBe("0.01"); // cost
  });

  it("submits on Enter key in threshold input", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "100" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mockOnSave).toHaveBeenCalledWith(expect.objectContaining({ threshold: 100 }));
  });

  it("caps the threshold input at the API maximum", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const input = q('input[type="number"]') as HTMLInputElement;
    expect(input.max).toBe("1000000000000");
  });

  it("refuses a fraction of a token inline, before any request", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "1500.5" } });

    expect(screen.getByRole("alert").textContent).toBe(
      "A token limit is a whole number of tokens.",
    );
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("limit-threshold-error");
    expect((q(".btn--primary") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockOnSave).not.toHaveBeenCalled();
  });

  it("takes a fraction of a dollar, and refuses it once the metric is tokens", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.change(qa("select")[0], { target: { value: "cost" } });
    fireEvent.input(input, { target: { value: "0.5" } });
    expect(q(".modal-card__field-error")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect((q(".btn--primary") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(qa("select")[0], { target: { value: "tokens" } });
    expect(screen.getByRole("alert").textContent).toBe("A token limit is at least 1 token.");
  });

  it("refuses a threshold above a trillion inline", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "1000000000001" } });
    expect(screen.getByRole("alert").textContent).toBe("A limit is at most 1,000,000,000,000.");
    expect((q(".btn--primary") as HTMLButtonElement).disabled).toBe(true);
  });

  it("has correct aria attributes on dialog", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));

    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe("limit-modal-title");
  });

  it("shows Edit rule title and Save changes button in edit mode", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        editData={{ metric_type: "cost", threshold: 25, period: "week", action: "block" }}
      />
    ));
    expect(screen.getByText("Edit rule")).toBeDefined();
    expect(screen.getByText("Save changes")).toBeDefined();
  });

  it("pre-fills form fields from editData", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        editData={{ metric_type: "cost", threshold: 25.5, period: "week", action: "both" }}
      />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    expect(input.value).toBe("25.5");

    const selects = qa("select");
    expect((selects[0] as HTMLSelectElement).value).toBe("cost");
    expect((selects[1] as HTMLSelectElement).value).toBe("week");

    const toggle = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
  });

  it("pre-fills Block as chosen when editData action is block", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        editData={{ metric_type: "tokens", threshold: 100, period: "day", action: "block" }}
      />
    ));
    const toggle = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
  });

  it("pre-fills Alert as chosen when editData action is notify", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        editData={{ metric_type: "tokens", threshold: 100, period: "day", action: "notify" }}
      />
    ));
    const toggle = q('input[name="limit-action"][value="both"]') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect((q('input[name="limit-action"][value="notify"]') as HTMLInputElement).checked).toBe(true);
  });

  it("switches back to Alert after choosing Block", () => {
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={mockOnSave} />
    ));
    fireEvent.click(q('input[name="limit-action"][value="both"]') as HTMLInputElement);
    fireEvent.click(q('input[name="limit-action"][value="notify"]') as HTMLInputElement);
    fireEvent.input(q('input[type="number"]') as HTMLInputElement, { target: { value: "5" } });
    fireEvent.click(q(".btn--primary") as HTMLButtonElement);
    expect(mockOnSave).toHaveBeenCalledWith({
      metric_type: "tokens",
      threshold: 5,
      period: "day",
      action: "notify",
    });
  });

  it("starts on the default period and shows the given description", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        defaultPeriod="month"
        description="This limit counts every request that carries project: website, from any key."
      />
    ));
    expect((qa("select")[1] as HTMLSelectElement).value).toBe("month");
    expect(
      screen.getByText("This limit counts every request that carries project: website, from any key."),
    ).toBeDefined();
    expect((q('input[name="limit-action"][value="notify"]') as HTMLInputElement).checked).toBe(true);
  });

  it("shows Create rule title when editData is null", () => {
    render(() => (
      <LimitRuleModal
        open={true}
        onClose={mockOnClose}
        onSave={mockOnSave}
        editData={null}
      />
    ));
    const title = q("#limit-modal-title") as HTMLElement;
    expect(title.textContent).toBe("Create rule");
  });

  it("shows Saving... and disables button during async onSave", async () => {
    let resolveSave: () => void;
    const asyncSave = vi.fn(() => new Promise<void>((r) => { resolveSave = r; }));
    render(() => (
      <LimitRuleModal open={true} onClose={mockOnClose} onSave={asyncSave} />
    ));

    const input = q('input[type="number"]') as HTMLInputElement;
    fireEvent.input(input, { target: { value: "50000" } });

    const btn = q(".btn--primary") as HTMLButtonElement;
    fireEvent.click(btn);

    await vi.waitFor(() => {
      expect(btn.querySelector(".spinner")).not.toBeNull();
      expect(btn.disabled).toBe(true);
    });

    resolveSave!();
    await vi.waitFor(() => {
      expect(btn.textContent).toBe("Create rule");
      expect(btn.disabled).toBe(true); // threshold reset to empty, so disabled
    });
  });
});

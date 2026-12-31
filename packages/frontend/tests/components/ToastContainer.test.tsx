import { describe, it, expect, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import ToastContainer from "../../src/components/ToastContainer";
import { addToast, dismissToast, toasts } from "../../src/services/toast-store";

describe("ToastContainer", () => {
  beforeEach(() => {
    for (const t of toasts()) dismissToast(t.id);
  });

  it("renders empty when no toasts", () => {
    const { container } = render(() => <ToastContainer />);
    expect(container.querySelectorAll(".toast").length).toBe(0);
  });

  it("renders a toast message", () => {
    addToast("error", "Something went wrong");
    const { container } = render(() => <ToastContainer />);
    expect(screen.getByText("Something went wrong")).toBeDefined();
    expect(container.querySelector(".toast--error")).not.toBeNull();
  });

  it("renders multiple toasts", () => {
    addToast("success", "Saved!");
    addToast("warning", "Watch out");
    const { container } = render(() => <ToastContainer />);
    expect(container.querySelectorAll(".toast").length).toBe(2);
  });

  it("has dismiss button", () => {
    addToast("success", "Done");
    render(() => <ToastContainer />);
    expect(screen.getByLabelText("Dismiss notification")).toBeDefined();
  });

  it("runs the action of a toast and closes it", () => {
    let undone = 0;
    addToast("success", "Saved", undefined, { label: "Undo", run: () => undone++ });
    render(() => <ToastContainer />);
    fireEvent.click(screen.getByText("Undo"));
    expect(undone).toBe(1);
    expect(toasts()).toHaveLength(0);
  });

  it("has role=alert for accessibility", () => {
    addToast("error", "Alert");
    render(() => <ToastContainer />);
    expect(screen.getByRole("alert")).toBeDefined();
  });
});

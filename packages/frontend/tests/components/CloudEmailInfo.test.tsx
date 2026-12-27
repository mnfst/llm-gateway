import { describe, it, expect } from "vitest";
import { render } from "@solidjs/testing-library";
import CloudEmailInfo from "../../src/components/CloudEmailInfo";

describe("CloudEmailInfo", () => {
  it("displays the user email", () => {
    const { container } = render(() => <CloudEmailInfo email="user@manifest.build" />);
    expect(container.textContent).toContain("user@manifest.build");
  });
});

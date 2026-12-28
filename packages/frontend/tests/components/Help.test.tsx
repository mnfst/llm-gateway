import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@solidjs/testing-library";

vi.mock("@solidjs/meta", () => ({
  Title: (props: Record<string, unknown>) => <title>{props.children}</title>,
  Meta: () => null,
}));

import Help from "../../src/pages/Help";

describe("Help", () => {
  it("Calendly link has correct href", () => {
    render(() => <Help />);
    const links = screen.getAllByRole("link");
    const bookLink = links.find((l) => l.textContent?.includes("Book"));
    expect(bookLink?.getAttribute("href")).toBe(
      "https://calendly.com/sebastien-manifest/15min",
    );
  });

  it("Calendly link opens in new tab with noopener noreferrer", () => {
    render(() => <Help />);
    const links = screen.getAllByRole("link");
    const bookLink = links.find((l) => l.textContent?.includes("Book"));
    expect(bookLink?.getAttribute("target")).toBe("_blank");
    expect(bookLink?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("Email link is mailto", () => {
    render(() => <Help />);
    const links = screen.getAllByRole("link");
    const contactLink = links.find((l) => l.textContent?.includes("Contact"));
    expect(contactLink?.getAttribute("href")).toBe(
      "mailto:sebastien@manifest.build",
    );
  });

  it("shows the support email address with the response window", () => {
    render(() => <Help />);
    expect(
      screen.getByText(/sebastien@manifest.build/),
    ).toBeDefined();
    expect(
      screen.getByText(/we typically respond within 24 hours/),
    ).toBeDefined();
  });
});

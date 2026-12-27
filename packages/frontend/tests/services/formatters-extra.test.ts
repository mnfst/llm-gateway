import { describe, it, expect } from "vitest";
import {
  formatNumber,
  formatCost,
  formatTrend,
  sortedHeaderEntries,
} from "../../src/services/formatters.js";

describe("formatNumber edge cases", () => {
  it("formats exactly 1000 as 1k", () => {
    expect(formatNumber(1000)).toBe("1k");
  });

  it("formats exactly 1000000 as 1M", () => {
    expect(formatNumber(1_000_000)).toBe("1M");
  });

  it("formats negative numbers", () => {
    expect(formatNumber(-500)).toBe("-500");
  });

  it("formats very large millions", () => {
    expect(formatNumber(1_500_000_000)).toBe("1500M");
  });
});

describe("formatCost edge cases", () => {
  it("formats costs with many decimal places (rounds to 2)", () => {
    expect(formatCost(3.456)).toBe("$3.46");
    expect(formatCost(3.454)).toBe("$3.45");
  });
});

describe("formatTrend edge cases", () => {
  it("formats fractional trend (rounds)", () => {
    expect(formatTrend(12.7)).toBe("+13%");
    expect(formatTrend(-12.3)).toBe("-12%");
  });
});

describe("sortedHeaderEntries", () => {
  it("returns an empty array for null or undefined input", () => {
    expect(sortedHeaderEntries(null)).toEqual([]);
    expect(sortedHeaderEntries(undefined)).toEqual([]);
  });

  it("sorts header entries alphabetically by key", () => {
    expect(
      sortedHeaderEntries({ "x-custom": "1", authorization: "secret", "user-agent": "curl" }),
    ).toEqual([
      ["authorization", "secret"],
      ["user-agent", "curl"],
      ["x-custom", "1"],
    ]);
  });
});

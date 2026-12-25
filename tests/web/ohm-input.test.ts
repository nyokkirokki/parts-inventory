import { describe, expect, it } from "vitest";
import { engineeringValue, invalidQuantity, splitQuantity } from "../../src/shared/engineering";

describe("resistance input", () => {
  it.each([
    ["22k", "Ω", "22k", "Ω"],
    ["22k", "\u2126", "22k", "Ω"],
    ["22k", " Ω ", "22k", "Ω"],
    ["22k\u2126", "Ω", "22k", "Ω"],
    ["22k\u2126", "k\u2126", "22", "kΩ"],
    ["22", "k\u2126", "22", "kΩ"],
    ["22k\u2126", "", "22kΩ", ""],
  ])("preserves 22 kΩ for %s / %s", (value, unit, stored, symbol) => {
    const input = { key: "抵抗値", value, unit };
    expect(invalidQuantity(input, [])).toBe(false);
    expect(invalidQuantity(input, [], true)).toBe(false);
    const saved = splitQuantity(input);
    expect(saved.value).toBe(stored);
    expect(saved.unit).toBe(symbol);
    expect(splitQuantity(saved)).toEqual(saved);
    expect(engineeringValue(saved.key, saved.value, saved.unit)).toBe(22000);
  });

  it("rejects conflicting prefixes even with the alternate ohm sign", () => {
    const input = { key: "resistance", value: "22k\u2126", unit: "MΩ" };
    expect(invalidQuantity(input, [])).toBe(true);
    expect(splitQuantity(input)).toEqual(input);
  });
});

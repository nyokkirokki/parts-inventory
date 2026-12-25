import { it, expect } from "vitest";
import {
  duplicateQuantity,
  engineeringValue,
  splitQuantity,
} from "../../src/shared/engineering";

it("distinguishes milli and mega and accepts prefixes in either field", () => {
  for (const [prefix, multiplier] of Object.entries({
    a: 1e-18,
    f: 1e-15,
    p: 1e-12,
    n: 1e-9,
    u: 1e-6,
    µ: 1e-6,
    μ: 1e-6,
    m: 1e-3,
    k: 1e3,
    M: 1e6,
    G: 1e9,
    T: 1e12,
    P: 1e15,
    E: 1e18,
  })) {
    expect(engineeringValue("resistance", "1" + prefix, "Ω")).toBe(multiplier);
    expect(engineeringValue("抵抗値", "1", prefix + "Ω")).toBe(multiplier);
    expect(engineeringValue("resistance", "1" + prefix + "Ω")).toBe(multiplier);
  }
  expect(engineeringValue("capacitance", "22u", "F")).toBe(0.000022);
  expect(engineeringValue("capacitance", "0.022", "mF")).toBe(0.000022);
  expect(engineeringValue("tolerance", "±5", "%")).toBe(5);
  expect(engineeringValue("power_rating", "1/4", "W")).toBe(0.25);
  expect(engineeringValue("capacitance", "22u", "nF")).toBeNull();
  expect(engineeringValue("resistance", "22uF")).toBeNull();
  expect(engineeringValue("package", "0805")).toBeNull();
  expect(
    splitQuantity({ key: "capacitance", value: "22uF", unit: "F" }),
  ).toMatchObject({ value: "22u", unit: "F" });
});

it("allows unrelated edits to existing conflicts, but never creates new ones", () => {
  const pair = [
    { key: "静電容量", value: "22u" },
    { key: "capacitance", value: "47u" },
  ];
  expect(duplicateQuantity(pair)).toBe("静電容量");
  expect(duplicateQuantity(pair, pair)).toBeNull();
  expect(
    duplicateQuantity([
      { key: "supply_voltage", value: "5" },
      { key: "rated_voltage", value: "10" },
    ]),
  ).toBeNull();
});

it("distinguishes exa from scientific notation and pico from peta", () => {
  expect(engineeringValue("resistance", "1E")).toBe(1e18);
  expect(engineeringValue("resistance", "1E3")).toBe(1000);
  expect(engineeringValue("resistance", "1E-3Ω")).toBe(0.001);
  expect(engineeringValue("resistance", "1P")).toBe(1e15);
  expect(engineeringValue("resistance", "1p")).toBe(1e-12);
  expect(engineeringValue("resistance", "1Z")).toBeNull();
});

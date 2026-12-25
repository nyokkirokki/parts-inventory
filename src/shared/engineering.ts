import { slugify } from "./slugify";
import type { PartAttribute } from "./types";

// Only explicit electrical keys participate. In particular, supply voltage and
// rated voltage must remain independent even if their units are identical.
export const quantities = [
  { keys: ["capacitance", "静電容量"], base: "F" },
  { keys: ["resistance", "抵抗値"], base: "Ω" },
  { keys: ["frequency", "周波数"], base: "Hz" },
  { keys: ["power_rating", "定格電力"], base: "W" },
  { keys: ["voltage", "定格電圧"], base: "V" },
  { keys: ["rated_voltage", "耐圧"], base: "V" },
  { keys: ["supply_voltage", "電源電圧"], base: "V" },
  { keys: ["tolerance", "許容差"], base: "%" },
  { keys: ["inductance", "インダクタンス"], base: "H" },
].map((q) => ({ ...q, keys: [...q.keys, slugify(q.keys[1])] }));
export const scales: Record<string, number> = {
  "": 1,
  a: 1e-18,
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  μ: 1e-6,
  µ: 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
};
export function quantity(key: string) {
  return quantities.find((q) => q.keys.includes(key.trim().toLowerCase()));
}

// U+2126 OHM SIGN and U+03A9 GREEK CAPITAL LETTER OMEGA are equivalent.
function canonicalOhms(text: string) {
  return text.replace(/\u2126/g, "Ω");
}

export function engineeringValue(
  key: string,
  value: string,
  unit?: string | null,
) {
  const base = quantity(key)?.base;
  if (!base) return null;
  const trimmed = canonicalOhms(value.trim());
  const match =
    /^(\d+\/\d+|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/.exec(
      base === "%" ? trimmed.replace(/^±/, "") : trimmed,
    );
  if (!match) return null;
  const [, magnitude, suffix] = match;
  const field = canonicalOhms(unit?.trim() || base);
  const complete = suffix.endsWith(base)
    ? suffix
    : suffix
      ? suffix + base
      : field;
  const prefix = complete.slice(0, -base.length);
  if (
    !complete.endsWith(base) ||
    !Object.hasOwn(scales, prefix) ||
    (suffix &&
      field !== base &&
      scales[field.slice(0, -base.length)] !== scales[prefix]) ||
    !field.endsWith(base) ||
    (base === "%" && prefix)
  )
    return null;
  const [num, denominator = 1] = magnitude.split("/").map(Number);
  if (denominator === 0 || (magnitude.includes("/") && base !== "W"))
    return null;
  const result = (num / denominator) * scales[prefix];
  return Number.isFinite(result) ? Number(result.toPrecision(15)) : null;
}

// Text fields may contain notes or ranges. Check single quantities in all
// write paths, while numeric definitions also reject non-quantity text.
export function invalidQuantity(
  attribute: PartAttribute,
  previous: PartAttribute[],
  numeric = false,
) {
  const { key, value, unit } = attribute;
  if (
    !quantity(key) ||
    previous.some(
      (b) =>
        b.key === key && b.value === value && (b.unit ?? "") === (unit ?? ""),
    )
  )
    return false;
  if (
    !numeric &&
    !/^[±+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+|\/\d+)?\s*[a-zA-ZΩ\u2126µμ%]*$/.test(
      value.trim(),
    )
  )
    return false;
  return engineeringValue(key, value, unit) === null;
}

export function duplicateQuantity(
  attributes: PartAttribute[],
  previous: PartAttribute[] = [],
) {
  for (const q of quantities) {
    const matches = attributes.filter(
      (a) => quantity(a.key) === q && a.value.trim(),
    );
    if (
      matches.length > 1 &&
      !matches.every((a) =>
        previous.some(
          (b) =>
            b.key === a.key &&
            b.value === a.value &&
            (b.unit ?? "") === (a.unit ?? ""),
        ),
      )
    )
      return q.keys[1];
  }
  return null;
}

// Keep the user's prefix in the value field (22u + F). Strip a repeated
// unit only for a recognized quantity, never by guessing at arbitrary text.
export function splitQuantity(a: PartAttribute): PartAttribute {
  const base = quantity(a.key)?.base;
  if (!base || engineeringValue(a.key, a.value, a.unit) === null) return a;
  const value = canonicalOhms(a.value.trim());
  const unit = a.unit == null ? a.unit : canonicalOhms(a.unit.trim());
  const suffix = unit && value.endsWith(base)
    ? value.slice(0, -base.length).trim()
    : value;
  const prefix = suffix.slice(-1);
  const storedValue =
    unit && unit !== base && Object.hasOwn(scales, prefix)
      ? suffix.slice(0, -1).trim()
      : suffix;
  return storedValue === a.value && unit === a.unit
    ? a
    : { ...a, value: storedValue, unit, normalizedValue: undefined };
}

// Explicit inventory vocabulary. Do not infer values from part numbers or merge
// unrelated voltage specifications (supply, forward, breakdown, etc.).
export const SPEC_IDENTITIES = {
  package: ["package", "パッケージ"],
  voltage: ["voltage", "rated_voltage", "rated-voltage", "定格電圧", "耐圧"],
  capacitance: ["capacitance", "静電容量"],
  material: ["material", "材質"],
  resistance: ["resistance", "抵抗値"],
  mounting_type: ["mounting_type", "mounting-type", "実装形態"],
} as const;

export function specificationIdentity(key: string | null | undefined, label: string | null | undefined): string | null {
  const token = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
  const k = token(key), l = token(label);
  for (const [id, aliases] of Object.entries(SPEC_IDENTITIES)) {
    const terms: readonly string[] = aliases;
    // An explicitly different label must not be overridden by the key.
    if ((terms.includes(k) && (!l || terms.includes(l) || l === k)) ||
        (terms.includes(l) && !Object.entries(SPEC_IDENTITIES).some(([other, a]) => other !== id && (a as readonly string[]).includes(k)))) return id;
  }
  return null;
}

// Shared ranking for both typed and legacy candidates. Exact IDs are handled
// by the caller. A legacy key can be Japanese text with a missing label.
export function specificationMatchRank(target: { key: string; label: string }, value: { key: string; label?: string | null }, cross: boolean): number | null {
  const k = value.key, l = value.label ?? "";
  if (k === target.key && (!cross || !l.trim() || l === target.label)) return 0;
  const identity = specificationIdentity(target.key, target.label);
  if (identity && identity === specificationIdentity(k, l)) return 1;
  if (l === target.label || (!l.trim() && k === target.label)) return 2;
  return null;
}

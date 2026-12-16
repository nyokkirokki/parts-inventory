import type { PartAttribute, PartSummary } from "./types";

export function readPartAttributes(part: Pick<PartSummary, "attributes" | "attributeValues">): PartAttribute[] {
  const values = new Map<string, PartAttribute>();
  for (const a of part.attributes ?? []) if (!values.has(a.key)) values.set(a.key, {...a});
  for (const a of part.attributeValues ?? []) {
    const raw = a.valueText != null && a.valueText.trim() !== "" ? a.valueText :
      a.valueNumber != null ? String(a.valueNumber) : null;
    if (raw !== null) values.set(a.key, {...values.get(a.key), key:a.key, label:a.label, value:raw, unit:a.unit ?? null});
  }
  return [...values.values()];
}

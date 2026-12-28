import type { PartSummary } from "@shared/types";

export function isLowStock(part: PartSummary) {
  return part.lowStockThreshold > 0 && part.stockQuantity <= part.lowStockThreshold;
}

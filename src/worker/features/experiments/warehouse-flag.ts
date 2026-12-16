const LAB = "/labs/warehouse-3d";

// Account for equivalent URL path spellings before passing to the asset binding.
// Only classify this experiment's namespace; no rewriting of unrelated requests.
export function isWarehouseLabPath(pathname: string): boolean {
  let path = pathname;
  while (true) {
    const segments: string[] = [];
    for (const segment of path.replaceAll("\\", "/").split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") segments.pop();
      else segments.push(segment);
    }
    const normalized = "/" + segments.join("/").toLowerCase();
    if (normalized === LAB || normalized.startsWith(LAB + "/")) return true;
    // Decode valid escaped bytes independently, including mixed malformed escapes.
    // Each successful replacement shortens the string, so the loop terminates.
    const decoded = path.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    if (decoded === path) return false;
    path = decoded;
  }
}

export function isWarehouseEnabled(value: unknown): boolean {
  return value === "true";
}

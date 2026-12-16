import { useEffect, useState } from "react";

export const WAREHOUSE_LAB_URL = "/labs/warehouse-3d/index.html";
const STATUS_URL = "/api/experiments/warehouse-3d";

// Visibility only: the Worker independently authorizes all lab assets.
export function useWarehouseVisibility(): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      if (active) setEnabled(false);
    }, 3000);

    void (async () => {
      try {
        const response = await fetch(STATUS_URL, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return;
        const body: unknown = await response.json();
        if (active && !controller.signal.aborted && body !== null && typeof body === "object" &&
            "enabled" in body && body.enabled === true) setEnabled(true);
      } catch {
        // Optional navigation must never interrupt ordinary screens.
      } finally {
        window.clearTimeout(timer);
      }
    })();

    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return enabled;
}

import { createContext, useContext } from "react";
import type { AccessRole } from "@shared/access";

export const AccessContext = createContext<AccessRole>("viewer");

export function useAccess() {
  const role = useContext(AccessContext);
  return { isAdmin: role === "admin", canEdit: role === "admin" || role === "editor" };
}

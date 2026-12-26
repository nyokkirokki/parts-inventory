import { useEffect, useState, type ReactNode } from "react";
import type { AccessRole } from "@shared/access";
import { AccessContext } from "../lib/access";
import { apiClient } from "../lib/api-client";
import { Loading } from "./ui/Loading";

const delays = [1000, 2000];

export function SessionGate({ children }: { children: (role: AccessRole) => ReactNode }) {
  const [role, setRole] = useState<AccessRole>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load(retry: number) {
      try {
        const session = await apiClient.session();
        if (active) setRole(session.role);
      } catch (err) {
        if (!active) return;
        const networkFailure = err instanceof TypeError || (err instanceof Error && err.name === "TimeoutError");
        if (networkFailure && retry < delays.length) {
          timer = window.setTimeout(() => void load(retry + 1), delays[retry]);
          return;
        }
        setError(networkFailure ? "通信に失敗しました。接続を確認してください。" :
          err instanceof Error ? err.message : "権限を取得できませんでした。");
      }
    }
    void load(0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  if (error) return (
    <main className="mx-auto grid max-w-md justify-items-start gap-4 p-6">
      <p role="alert">{error}</p>
      <button type="button" className="btn btn-primary" onClick={() => {
        setError("");
        setAttempt(value => value + 1);
      }}>再試行</button>
    </main>
  );
  if (!role) return <Loading />;
  return <AccessContext.Provider value={role}>{children(role)}</AccessContext.Provider>;
}

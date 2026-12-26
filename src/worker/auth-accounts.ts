import type { AccessRole } from "../shared/access";

type Account = { role: AccessRole; user: string; password: string };
type AuthSettings = Partial<Record<`BASIC_AUTH_${"" | "EDITOR_" | "VIEWER_"}${"USER" | "PASSWORD"}`, string>>;

// The Worker and the pre-deployment check must interpret the same settings.
export function readAccounts(env: AuthSettings) {
  const accounts: Account[] = [];
  const errors: string[] = [];
  const admin = env.BASIC_AUTH_USER?.trim();
  const password = env.BASIC_AUTH_PASSWORD?.trim();
  if (!admin || admin.includes(":") || !password) {
    errors.push("BASIC_AUTH_USER / BASIC_AUTH_PASSWORD: 管理者の設定が不正です。");
  } else {
    accounts.push({ role: "admin", user: admin, password });
  }

  const optional: Account[] = [];
  for (const [role, prefix] of [["editor", "BASIC_AUTH_EDITOR"], ["viewer", "BASIC_AUTH_VIEWER"]] as const) {
    const user = env[`${prefix}_USER`]?.trim();
    const secret = env[`${prefix}_PASSWORD`]?.trim();
    if (!user && !secret) continue;
    if (!user || !secret || user.includes(":") || user === admin) {
      errors.push(`${prefix}_USER / ${prefix}_PASSWORD: ペアの不足、ユーザー名の重複または使用できない文字があります。`);
      continue;
    }
    optional.push({ role, user, password: secret });
  }
  // Never guess which role was intended for a duplicated username.
  if (optional.length === 2 && optional[0].user === optional[1].user) {
    errors.push("BASIC_AUTH_EDITOR_USER / BASIC_AUTH_VIEWER_USER: ユーザー名が重複しています。");
  } else {
    accounts.push(...optional);
  }
  return { accounts, errors };
}

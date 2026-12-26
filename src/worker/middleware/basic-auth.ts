import { readAccounts } from "../auth-accounts";
import { createMiddleware } from "hono/factory";
import type { AccessRole } from "@shared/access";
import type { Env } from "../types";

const REALM = "electronics-inventory";
export const BASIC_AUTH_CHALLENGE = `Basic realm="${REALM}", charset="UTF-8"`;

// Chromium may reload a navigation after the native auth prompt is cancelled.
// Cached credentials can already be gone by then, so both the route and the
// authentication middleware must return the same safe logout response.
export function logoutChallenge() {
  return new Response(`<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url=/">
<title>認証情報のリセット</title></head>
<body><main><h1>認証情報のリセット</h1>
<p>認証画面が表示されたら「キャンセル」を選んでください。</p>
<p>トップページに戻ります。自動で戻らない場合は<a href="/">トップページへ</a>。</p>
</main></body></html>`, {
    status: 401,
    headers: {
      "www-authenticate": BASIC_AUTH_CHALLENGE,
      "content-type": "text/html; charset=UTF-8",
    },
  });
}

function unauthorized() {
  return new Response("Authentication required.", {
    status: 401,
    headers: {
      "www-authenticate": BASIC_AUTH_CHALLENGE,
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;

  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }

  return diff === 0;
}

function parseBasicAuthorization(header: string | undefined): { user: string; password: string } | null {
  if (!header?.startsWith("Basic ")) return null;

  try {
    const bytes = Uint8Array.from(atob(header.slice("Basic ".length)), c => c.charCodeAt(0));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const separator = decoded.indexOf(":");
    if (separator < 0) return null;

    return {
      user: decoded.slice(0, separator),
      password: decoded.slice(separator + 1),
    };
  } catch {
    return null;
  }
}

export const requireBasicAuth = createMiddleware<Env>(async (c, next) => {
  const { accounts } = readAccounts(c.env);
  if (!accounts.some(account => account.role === "admin")) {
    return c.json(
      {
        error: {
          code: "BASIC_AUTH_NOT_CONFIGURED",
          message: "Basic authentication is not configured.",
        },
      },
      500,
    );
  }

  // Logout always challenges, even with a valid password.
  if (c.req.method === "POST" && c.req.path === "/api/logout") return next();

  const credentials = parseBasicAuthorization(c.req.header("authorization"));
  if (!credentials) return unauthorized();
  let role: AccessRole | undefined;
  for (const account of accounts) {
    const userMatches = timingSafeEqual(credentials.user, account.user);
    const passwordMatches = timingSafeEqual(credentials.password, account.password);
    if (userMatches && passwordMatches) role = account.role;
  }
  if (!role) return unauthorized();
  c.set("role", role);
  await next();
});

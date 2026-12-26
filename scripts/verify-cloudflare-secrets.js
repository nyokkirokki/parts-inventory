#!/usr/bin/env node
import { env } from "node:process";
import { readAccounts } from "../src/worker/auth-accounts.ts";

// Worker secrets may only exist in Cloudflare. Do not require copying them into CI.
if (process.argv.includes("--if-present") && !Object.keys(env).some(key => key.startsWith("BASIC_AUTH_"))) {
  console.warn("ローカルに認証設定がないため、Cloudflare Secrets の検証を省略しました。");
} else {
  const { errors } = readAccounts(env);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Basic認証の環境変数を検証しました。");
  }
}

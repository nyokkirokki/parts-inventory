import { app } from "./app";
import { BugReportsRepository } from "./features/bug-reports/bug-reports.repository";
import { purgeAuthLimits } from "./middleware/auth-limit";
import type { Env } from "./types";

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env["Bindings"]) {
    await Promise.all([
      new BugReportsRepository(env.DB).purgeExpired(),
      purgeAuthLimits(env.DB),
    ]);
  },
};

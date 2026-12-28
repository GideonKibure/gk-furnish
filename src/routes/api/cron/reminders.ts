import { createFileRoute } from "@tanstack/react-router";
import { refuseCronRequest } from "@/lib/cron-auth.server";

/**
 * Reminders and unpaid auto-cancel. Vercel runs it once a day (Hobby limit); cron-job.org calls it hourly.
 * Safe to call twice. `?dryRun=1` changes nothing.
 */
export const Route = createFileRoute("/api/cron/reminders")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = refuseCronRequest(request);
        if (refused) return refused;
        const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { runReminders } = await import("@/lib/reminders.server");
          const result = await runReminders(supabaseAdmin, { dryRun });
          const { markHeartbeat } = await import("@/lib/heartbeat.server");
          await markHeartbeat("reminders");
          return Response.json(result);
        } catch (err) {
          console.error("[reminders cron]", err instanceof Error ? err.message : "error");
          return Response.json({ ok: false }, { status: 500 });
        }
      },
    },
  },
});

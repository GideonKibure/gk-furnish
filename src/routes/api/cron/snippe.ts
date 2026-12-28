import { createFileRoute } from "@tanstack/react-router";
import { refuseCronRequest } from "@/lib/cron-auth.server";

/**
 * Backup check for Snippe. The webhook is the fast path; this catches a missed webhook.
 * Vercel runs it once a day (Hobby limit); cron-job.org calls it every 5 minutes. Safe to call twice.
 */
export const Route = createFileRoute("/api/cron/snippe")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = refuseCronRequest(request);
        if (refused) return refused;
        try {
          const { snippeReconcileEnabled } = await import("@/lib/snippe-decision");
          if (!snippeReconcileEnabled(process.env))
            return Response.json({ ok: true, skipped: true });
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { reconcileOpenSnippePayments } = await import("@/lib/order-payments.server");
          await reconcileOpenSnippePayments(supabaseAdmin, {
            limit: 20,
            minAgeMs: 2 * 60 * 1000,
            maxAgeMs: 48 * 60 * 60 * 1000,
          });
          const { markHeartbeat } = await import("@/lib/heartbeat.server");
          await markHeartbeat("snippe_reconcile");
          return Response.json({ ok: true });
        } catch (err) {
          console.error("[snippe cron]", err instanceof Error ? err.message : "error");
          return Response.json({ ok: false }, { status: 500 });
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { refuseCronRequest } from "@/lib/cron-auth.server";

/**
 * Backup check for PalmPesa (and Snippe). The callback is the fast path; this catches a missed callback.
 * Vercel runs it once a day (Hobby limit); cron-job.org can call it more often. Safe to call twice.
 */
export const Route = createFileRoute("/api/cron/palmpesa")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = refuseCronRequest(request);
        if (refused) return refused;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { reconcileOpenPalmPayments, reconcileOpenSnippePayments } = await import("@/lib/order-payments.server");
          if (process.env["PAYMENT_MODE"] === "palmpesa") await reconcileOpenPalmPayments(supabaseAdmin, { limit: 20 });
          await reconcileOpenSnippePayments(supabaseAdmin, { limit: 20 });
          return Response.json({ ok: true });
        } catch (err) {
          console.error("[palmpesa cron]", err instanceof Error ? err.message : "error");
          return Response.json({ ok: false }, { status: 500 });
        }
      },
    },
  },
});

/**
 * Checks `Authorization: Bearer <CRON_SECRET>` on the /api/cron/* routes.
 * Vercel Cron sends this header itself when CRON_SECRET is set in the project;
 * an outside scheduler (cron-job.org) must send the same header.
 * Returns a response to send back when the request is refused, or null when it may run.
 */
export function refuseCronRequest(request: Request): Response | null {
  const secret = process.env["CRON_SECRET"]?.trim();
  if (!secret) {
    console.error("[cron] CRON_SECRET is not set; refusing scheduled job");
    return new Response("Server configuration error", { status: 500 });
  }
  const auth = request.headers.get("authorization") ?? "";
  if (!sameText(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });
  return null;
}

/** Compares in time that does not depend on where the strings first differ. */
function sameText(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}

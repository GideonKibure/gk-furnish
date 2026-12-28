# Development

GK Furnish uses pnpm. Do not run `npm install` or `yarn`.

## Staging database

The shop database and a development server must not be the same project. Local `.env` today has no staging switch. `pnpm dev` writes to whatever `SUPABASE_URL` is in that file.

1. In Supabase, create a new project for staging. Do not reuse the live project.
2. In the staging SQL editor, run every file in `drizzle/migrations/` in numeric order, from `0000` through the latest file. Run each file once. They are written to be safe to run again.
3. Copy `.env.example` to `.env` on your machine (this file is gitignored).
4. Fill `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and the `VITE_` copies from the **staging** project settings. The service-role key is server only. Never put it in a `VITE_` variable, in git, or in chat.
5. Set `APP_ENV=staging`.
6. Set `SUPABASE_PRODUCTION_URL` to the live project URL (`https://….supabase.co` only, no key). If a development server is still pointed at that host, it prints a warning and continues. It does not block the server.
7. Use staging Snippe keys if Snippe gives you a sandbox. Keep `SNIPPE_API_KEY` and `SNIPPE_WEBHOOK_SECRET` server only. Set `SNIPPE_ENABLED=true` or Snippe will not mark a payment paid. The checkout page can still send a prompt when only the API key is set.

`APP_ENV` is `production`, `staging`, or `development`.

## Gates

From the project folder:

```bash
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm lint
pnpm test
pnpm build
```

`pnpm test` uses Node's built-in test runner. It does not need Vitest.

## Migrations

Add a new numbered SQL file under `drizzle/migrations/`. Do not drop or rename a column the running site reads. Apply the file yourself in the Supabase SQL editor for the project you are changing. Apply staging first. The running site must keep working before the new SQL is applied.

`0024_allow_payment_confirmation.sql` must be applied on a database before Snippe or the owner can mark a payment paid. Until then, payment updates are rejected by the database.

## Webhooks on your machine

Snippe calls a public URL. Your laptop is not public.

1. Put the webhook secret in `.env` as `SNIPPE_WEBHOOK_SECRET`. Do not pass it on the command line and do not paste it into chat.
2. Start the app with `pnpm dev`.
3. Use a tunnel you trust, and set `SNIPPE_WEBHOOK_URL` to `https://<tunnel>/api/webhooks/snippe`. The server sends that URL when it creates a payment.
4. A request with a bad signature is rejected. Do not log the raw webhook body.
5. The backup checks are `GET /api/cron/snippe` and `GET /api/cron/palmpesa`. Send `Authorization: Bearer <CRON_SECRET>`; without `CRON_SECRET` set they refuse to run. Do not put the secret in a screenshot.

PalmPesa stays off unless `PAYMENT_MODE` is exactly `palmpesa`.

## Scheduled jobs

Vercel Hobby runs cron jobs at most once a day, so `vercel.json` runs each job daily (times are UTC, and Hobby may start a job any time within that hour):

| Route | Vercel (daily) | cron-job.org | What it does |
| --- | --- | --- | --- |
| `/api/cron/snippe` | 03:00 | every 5 minutes | Asks Snippe about open payments whose webhook was missed; expires unconfirmed prompts |
| `/api/cron/palmpesa` | 03:30 | every 5 minutes, only if `PAYMENT_MODE=palmpesa` | The same for PalmPesa (it also re-checks Snippe) |
| `/api/cron/reminders` | 06:00 | hourly | Payment reminders and unpaid auto-cancel (does nothing until switched on in admin settings) |

The pay, tracking, account and admin pages also check open payments whenever they are opened. Every job is safe to run twice: payments only change from `pending` once, stock release is claimed, and reminders are recorded in `reminder_sends`.

Set up the frequent runs on [cron-job.org](https://cron-job.org) (free):

1. Set `CRON_SECRET` in Vercel → Project → Settings → Environment Variables (Production) to a long random value, then redeploy. Without it every cron route answers 500.
2. On cron-job.org create one job per row above: URL `https://gkfurnish.co.tz/api/cron/...`, method GET, and under Advanced add the header `Authorization` with the value `Bearer <CRON_SECRET>`.
3. Turn on failure notifications. A 401 means the header is wrong; a 500 means `CRON_SECRET` is missing or the job failed (see Vercel logs).
4. Admin → Health shows the last Snippe check and reminders run.

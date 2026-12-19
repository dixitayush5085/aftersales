# Shadow testing and Excel cutover

Keep Excel running in parallel until this checklist is signed off. After Sales is the operational workspace; Excel remains the shadow ledger. Do not turn Excel off on the first matching day.

## Env and secret hygiene

Leave live host `.env` files unchanged. Unused keys can stay; removing them is not required for this rollout.

- After Sales runtime reads `MONGODB_URI`, `MONGODB_DB`, `AUTH_SECRET`, `AUTH_URL`, `APP_URL`, and `LMS_WEBHOOK_SECRET`.
- After Sales does **not** read `AFTER_SALES_WEBHOOK_URL` or `AFTER_SALES_WEBHOOK_SECRET`. Those belong on LMS backend. Inbound HMAC uses `LMS_WEBHOOK_SECRET`, which must match LMS `AFTER_SALES_WEBHOOK_SECRET`.
- `LMS_MONGODB_DB` is not used at runtime. There is no current `import:lms` script.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` are unused by the Next.js app. Keep them on the After Sales host `.env` because the production e2e harness reads them from the container.
- LMS backend reads `AFTER_SALES_WEBHOOK_*` and `MONGODB_DB` (default `lead-management`). It does not read `LMS_MONGODB_DB`.
- Production must set real secrets. After Sales `secret-box.ts` falls back to `dev-aftersales-auth-secret` if `AUTH_SECRET` is missing. LMS JWT falls back to `your-secret-key`. `seed-admin` falls back to `Admin@123`. `.env.example` placeholders such as `change-me` / `replace-with-*` are reminders only.

## Before the parallel run

- LMS `AFTER_SALES_WEBHOOK_URL` and `AFTER_SALES_WEBHOOK_SECRET` are set, and the secret matches After Sales `LMS_WEBHOOK_SECRET`.
- After Sales `AUTH_SECRET` is a production value. Do not rely on the `dev-aftersales-auth-secret` fallback in `secret-box.ts`.
- LMS `JWT_SECRET` is set. Do not rely on the `your-secret-key` fallback.
- `seed-admin` is not using the default `Admin@123` password.
- Billing Settings are complete (legal name, GSTIN, address, state code).
- Deferred extras stay off: SKU catalog expansions, wholesale portals, catalog PDFs, FBA/FBD commission sheets.
- `amountPaid` edits after conversion stay in LMS. After Sales does not create automatic delta payments.

## Daily shadow checks

1. Convert a real LMS lead and confirm one After Sales client, track, platforms, GST, and opening payment.
2. Replay or retry the same conversion and confirm `Client.salesAmount` and the LMS opening payment do not change.
3. Record a manual payment and a client sale in After Sales with Transaction ID and payment proof. Confirm Excel still has the same cash movement.
4. Compare contract total, paid-to-date, and pending for a sample of clients. Pending is LMS contract amount minus non-voided After Sales payments.
5. Issue or view a GST invoice and a no-GST invoice. Confirm balance due against the same client in Excel.
6. Confirm Account Specialist / employee views hide idle-stock and booked-stock valuation cards.

## Known comparison gaps

- The dashboard pending list shows only the **top 8** clients by outstanding balance. Use Clients or each Payments tab for the full set. `pendingClients` / `partialClients` counts are complete; the named list is capped.
- Clients with **no LMS contract amount** (`salesAmount` missing or 0) cannot compute a pending balance. Payments still record. Keep those rows on the Excel sheet until LMS has a contract amount.
- Historical sales and LMS opening payments may have no proof file. New manual sales and payments require proof.
- Invoice CSV now includes GST treatment and balance due. Excel GST sheets may still use older column names during the parallel run.

## Cutover

- Two consecutive weeks of matching collected totals and pending totals, allowing only the gaps above.
- No open webhook `failed` conversions.
- Admin confirms unused host keys (`AFTER_SALES_WEBHOOK_*` on After Sales, `LMS_MONGODB_DB`) were left in place and did not need to be removed.
- Excel stays available read-only for one more billing cycle after cutover.

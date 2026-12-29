# Public Netlify Demo — Deployment and Security Checklist

This project is a virtual-money simulator only. It does not connect to NPCI, banks, live UPI,
or real funds. Display this clearly on the site and in any public description.

## What this hardening patch adds
- Database-backed fixed-window rate limiting for registration, login and transfers.
- IP bucket hashing with a dedicated server-only `RATE_LIMIT_SECRET`.
- Netlify client IP is read from `x-nf-client-connection-ip`; production does not trust
  arbitrary `X-Forwarded-For` values.
- Same-origin checks on state-changing POST routes.
- JSON content-type and 8 KB request-body limits.
- Generic API error responses rather than returning raw Supabase/SQL errors.
- Transfer idempotency key is created once in the browser and reused after ambiguous retries.
- Security response headers.
- Netlify Next.js build configuration; Netlify automatically installs its current Next.js
  OpenNext runtime adapter. Do not add a static SPA fallback or force static export.

## Required environment variables
Set these in Netlify Project configuration → Environment variables, for Production and
Deploy Previews as appropriate. Then trigger a fresh deploy.

- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` (read only by server code; do not add a `NEXT_PUBLIC_` prefix)
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (server only; secret)
- `UPI_PIN_PEPPER` (server only; secret)
- `RATE_LIMIT_SECRET` (server only; secret; different from the PIN pepper)

Generate two independent 32-byte secrets locally, encode as base64, and do not paste them into
chat or commit them. The public key is allowed in the browser; the Supabase secret key and
both peppers must never have a `NEXT_PUBLIC_` prefix.

## Apply the new database migration
Apply `supabase/migrations/20261229125000_public_demo_rate_limits.sql` to the same Supabase
project before deploying this code. The API fails closed if the rate-limit RPC is unavailable.
Do not rerun the original five migrations.

## Netlify build settings
The root `netlify.toml` sets base directory `frontend`, build command `npm run build`,
publish directory `.next`, and Node 22. Netlify's Next.js runtime is auto-detected and
configured by Netlify; do not manually pin `@netlify/plugin-nextjs`.

## Public demo hardening checklist
1. Apply the new migration and verify `consume_demo_rate_limit` is executable only by
   `service_role`.
2. Add the six environment variables in Netlify. Mark the three server secrets as secret.
3. Ensure `SUPABASE_SECRET_KEY`, `UPI_PIN_PEPPER`, and `RATE_LIMIT_SECRET` are available to
   Builds and Functions/runtime; redeploy after any variable change.
4. In Supabase Auth, disable public email/password signup if not needed elsewhere; this app
   creates Auth users through the server Admin API. Keep Auth password policy appropriate.
5. Add Supabase Auth abuse controls / CAPTCHA if your chosen Auth configuration supports it.
   Registration is admin-created here, so the app's own IP limiter is essential.
6. Configure Netlify Advanced Web Security / firewall rate rules if included in your plan.
   Treat this as an additional perimeter layer, not a substitute for application limits.
7. Monitor Netlify function logs and Supabase database usage. Set spend/usage alerts.
8. Do not seed public users with reusable passwords or known PINs. Never publish the seed
   credential manifest.
9. Test the deployed preview with two accounts, then test invalid PIN lockout, duplicate
   retry, self-transfer, unknown recipient, insufficient balance and max amount.
10. Verify that `/api/account` without a session returns 401 and that direct browser writes
    to wallet/transaction/ledger tables are denied by RLS/grants.

## Rate limits currently configured in code
- Registration: 3 attempts per source IP per 60 minutes.
- Login: 10 attempts per source IP per 15 minutes.
- Transfer: 20 attempts per authenticated user per 10 minutes.
- PIN: existing database lockout of 5 failures for 15 minutes.

These limits are initial demo defaults. Adjust only after observing legitimate demo traffic.
A database-backed fixed-window limiter is not a full bot-management product; combine it with
Netlify WAF/firewall controls where available.

## Important remaining work before declaring production-ready
- Test Netlify build and native `argon2` packaging on the deployed runtime.
- Confirm the current Next.js 16.5.3 version and Node 22 compatibility in the Netlify build.
- Verify `x-nf-client-connection-ip` is present in deployed function requests. If absent,
  all visitors share the fallback bucket `unknown` and will be rate-limited together.
- Add an operational recovery workflow for Auth users created when PIN storage fails.
- Consider a CAPTCHA or challenge for registration, and abuse detection for distributed IPs.
- Review privacy/retention for mobile numbers and IP-derived rate-limit data.
- This is a public educational demo, not a production financial service.

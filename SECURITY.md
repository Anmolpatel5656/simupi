# Security Mechanisms

## 1. Authentication and sessions
- User credentials are handled through Supabase Auth.
- The app maps username/mobile identifier to the internal synthetic Auth email on the
  server before password sign-in.
- Session access and refresh tokens are stored in an HTTP-only cookie named
  `virtual_upi_session`.
- Cookie settings include `httpOnly`, `sameSite=lax`, path `/`, and `secure` in production.
- The server validates the access token with Supabase Auth and attempts refresh when needed.
- Logout clears the cookie.

## 2. Server-only privileged key
- The Supabase secret/service-role key is read only by server-side helpers.
- It must never be exposed through a `NEXT_PUBLIC_` variable or browser bundle.
- Privileged database queries use the authenticated user ID derived from the verified
  session, not a user ID accepted from the browser.

## 3. UPI PIN storage
- The four-digit PIN is validated on the server.
- The PIN is first transformed using HMAC-SHA256 with `UPI_PIN_PEPPER`.
- The HMAC key is base64-decoded and must contain at least 32 bytes.
- The transformed PIN is hashed with Argon2id (memoryCost 65536, timeCost 3,
  parallelism 1, hashLength 32, random 16-byte salt).
- Only the Argon2id hash is stored in the private credentials table.
- The pepper and plaintext PIN are not stored in the database.

## 4. PIN attempt controls
- The backend reads the private PIN authentication state.
- Failed attempts are recorded through a service-role-only database function.
- The database settings define a maximum of five attempts and a 15-minute lockout.
- Successful verification resets failed-attempt state.

## 5. Atomic transfers and ledger
- Browser roles cannot directly write wallet balances, transactions, or ledger entries.
- `process_virtual_transfer` is executable only by `service_role`.
- It validates the receiver, amount, wallet status, sender balance, and self-transfer rule.
- It locks both wallet rows in stable order to reduce deadlock risk.
- It updates both balances, creates the transaction, and inserts debit/credit ledger rows
  in one database transaction.
- It supports an idempotency key at the database function level.
- Ledger rows are protected against UPDATE and DELETE by a trigger.

## 6. Row-level security
- RLS is enabled on profiles, wallets, transactions, and ledger entries.
- Authenticated users can read their own profile and wallet.
- Transactions are readable only to their sender or receiver.
- Ledger entries are readable only for the user's own wallet.
- Public and authenticated roles do not receive direct write privileges.

## 7. Important limitations / hardening before production
- This is a simulator, not a real payment system.
- The current transfer API generates a fresh idempotency UUID per request; client retries
  are therefore not guaranteed to reuse the same key. For robust retry safety, accept and
  persist a client-generated idempotency key across retries.
- The current API uses a privileged server client for reads and must continue filtering
  every query by the verified session user ID. Consider using the user's JWT and RLS for
  reads as a further defense-in-depth measure.
- Add rate limiting and abuse monitoring to registration, login, and transfer endpoints
  before any public deployment.
- Add CSRF/origin protections appropriate to the deployment model.
- Rotate any secret that has ever been exposed.
- Do not use real bank credentials, real UPI IDs, or real funds.
\n\n## Public-demo hardening addendum\n\nThe public-demo patch adds a server-side database rate limiter, request-origin validation, bounded JSON request bodies, generic API errors, security headers, and a client-persisted idempotency key for transfer retries. It requires a sixth migration (`20261229125000_public_demo_rate_limits.sql`) and a new server-only `RATE_LIMIT_SECRET`. See `PUBLIC_DEMO_DEPLOYMENT.md` for exact deployment steps and remaining validation. These controls reduce abuse risk but do not make the simulator a regulated payment system or guarantee protection against distributed bots/DoS.\n
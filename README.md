# Virtual UPI database migrations

This package contains version-controlled Supabase SQL migrations for the Dummy UPI simulation portal.

## Scope
- User profiles and unique dummy UPI IDs
- Wallet accounts with balances stored as integer paise
- Opening balance of INR 10,000 for every Auth user created through the portal's controlled identity format
- Double-entry ledger and immutable ledger rows
- Private PIN credential storage and service-role-only PIN state functions
- Atomic, idempotent virtual transfers
- RLS read policies and explicit table/function privileges

## Important
1. The migrations do not create the 10 Auth users. Auth identities must be provisioned using the Supabase Auth Admin API from a trusted Node.js script after migrations are applied.
2. The PIN hash must be produced server-side using Argon2id and a secret pepper. Never send a PIN hash or service-role key to the browser.
3. The current SQL functions for PIN state and transfer are intended to be called only by a trusted backend using the service-role key. The backend must validate the caller's Supabase access token, derive sender user ID from the verified session, verify the PIN using Argon2id, record/reset failed attempts, and only then call `process_virtual_transfer`.
4. RLS protects client reads. Direct writes to balances, transactions, and ledger tables are revoked from API roles.
5. The existing `ensure_rls` event trigger is preserved. The migrations also explicitly enable RLS on public application tables.
6. No migration is applied by extracting this package. Review SQL first, then use `npx supabase db push --dry-run --remote` and `npx supabase db push --remote`.

## Expected project
- Supabase project ref: `khnzhlmhkjlvqvktytvc`
- PostgreSQL: 17.x
- Supabase CLI: 3.x

## Migration order
1. Core schema
2. Auth-user initialization and opening ledger entry
3. PIN credential functions
4. Atomic transfer function
5. RLS and privileges

The five files are timestamped and intended to be copied into `supabase/migrations/`.

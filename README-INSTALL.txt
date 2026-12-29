VIRTUAL UPI BACKEND INTEGRATION PATCH

This patch adds Next.js API routes for registration, login, logout, account data and transfers, plus a modified page.tsx that calls those APIs. It preserves globals.css and layout.tsx.

IMPORTANT BEFORE APPLYING
1. Stop the Next.js dev server (Ctrl+C).
2. Back up your current frontend folder.
3. Extract this ZIP into: C:\Users\User\virtual upi\frontend\
   Choose overwrite/merge when prompted. The ZIP paths begin with frontend/ so extract into the PROJECT ROOT instead if using the archive directly.
4. Confirm frontend/.env.local contains these names (values remain private):
   SUPABASE_URL
   SUPABASE_SECRET_KEY
   UPI_PIN_PEPPER
   NEXT_PUBLIC_SUPABASE_URL
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
5. Start using the known working command:
   Set-Location "C:\Users\User\virtual upi\frontend"
   & "C:\Program Files\nodejs\node.exe" ".\node_modules\next\dist\bin\next" dev

No SQL migration is included or required. Existing remote migrations are used.

SECURITY / LIMITATIONS
- SUPABASE_SECRET_KEY and UPI_PIN_PEPPER must never be NEXT_PUBLIC variables.
- Session tokens are stored in an HTTP-only cookie; logout clears it.
- Registration creates Auth user, database-triggered profile/wallet/initial credit, and Argon2id PIN hash.
- A PIN storage failure after Auth user creation may leave an account that needs repair; the API reports this instead of silently claiming success.
- Transfer note is not persisted because the current transactions schema has no note column.
- Transaction endpoint returns up to 100 latest rows.
- This is a virtual simulator, not a real UPI/banking integration.

After startup, test with two distinct accounts. Register account A, log out, register account B in another browser/incognito session, then transfer between their @dummyupi IDs. Verify balances and transaction rows in Supabase.

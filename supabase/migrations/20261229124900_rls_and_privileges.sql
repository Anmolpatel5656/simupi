BEGIN;

REVOKE ALL ON SCHEMA virtual_upi_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA virtual_upi_private FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.virtual_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own ON public.profiles
    FOR SELECT TO authenticated
    USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS wallet_accounts_select_own ON public.wallet_accounts;
CREATE POLICY wallet_accounts_select_own ON public.wallet_accounts
    FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS virtual_transactions_select_participant ON public.virtual_transactions;
CREATE POLICY virtual_transactions_select_participant ON public.virtual_transactions
    FOR SELECT TO authenticated
    USING (
        sender_user_id = (SELECT auth.uid())
        OR receiver_user_id = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS ledger_entries_select_own_account ON public.ledger_entries;
CREATE POLICY ledger_entries_select_own_account ON public.ledger_entries
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1
              FROM public.wallet_accounts AS wa
             WHERE wa.id = ledger_entries.wallet_account_id
               AND wa.user_id = (SELECT auth.uid())
        )
    );

-- The browser has read-only access subject to RLS; all writes go through trusted functions.
REVOKE ALL PRIVILEGES ON TABLE
    public.profiles,
    public.wallet_accounts,
    public.virtual_transactions,
    public.ledger_entries
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
    public.profiles,
    public.wallet_accounts,
    public.virtual_transactions,
    public.ledger_entries
TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.store_upi_pin_hash(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_upi_pin_auth_state(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_upi_pin_failure(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_upi_pin_failures(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_virtual_transfer(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_upi_pin_hash(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_upi_pin_auth_state(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_upi_pin_failure(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_upi_pin_failures(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_virtual_transfer(uuid, text, bigint, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.handle_new_virtual_upi_user() FROM PUBLIC, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

COMMIT;

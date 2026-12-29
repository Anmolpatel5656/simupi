BEGIN;

CREATE OR REPLACE FUNCTION public.handle_new_virtual_upi_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_username text;
    v_mobile_number text;
    v_upi_id text;
    v_initial_balance bigint;
    v_wallet_id uuid;
    v_transaction_id uuid;
BEGIN
    v_username := lower(btrim(coalesce(NEW.raw_user_meta_data ->> 'username', '')));
    v_mobile_number := btrim(coalesce(NEW.raw_user_meta_data ->> 'mobile_number', ''));

    IF v_username !~ '^[a-z0-9_]{3,24}$' THEN
        RAISE EXCEPTION 'INVALID_USERNAME_METADATA';
    END IF;

    IF v_mobile_number !~ '^[0-9]{10}$' THEN
        RAISE EXCEPTION 'INVALID_MOBILE_METADATA';
    END IF;

    IF NEW.email IS DISTINCT FROM (v_username || '@users.virtualupi.test') THEN
        RAISE EXCEPTION 'INVALID_INTERNAL_AUTH_EMAIL';
    END IF;

    v_upi_id := v_username || '@dummyupi';

    SELECT initial_balance_paise INTO v_initial_balance
      FROM virtual_upi_private.app_settings
     WHERE singleton = true;

    IF v_initial_balance IS NULL THEN
        RAISE EXCEPTION 'VIRTUAL_UPI_SETTINGS_NOT_CONFIGURED';
    END IF;

    INSERT INTO public.profiles (id, username, mobile_number, upi_id)
    VALUES (NEW.id, v_username, v_mobile_number, v_upi_id);

    INSERT INTO public.wallet_accounts (user_id, balance_paise, currency, status)
    VALUES (NEW.id, v_initial_balance, 'INR', 'ACTIVE')
    RETURNING id INTO v_wallet_id;

    INSERT INTO public.virtual_transactions (
        transaction_ref, transaction_type, sender_user_id, receiver_user_id,
        amount_paise, status, receiver_balance_after_paise
    )
    VALUES (
        'INIT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)),
        'INITIAL_CREDIT', NULL, NEW.id, v_initial_balance, 'SUCCESS', v_initial_balance
    )
    RETURNING id INTO v_transaction_id;

    INSERT INTO public.ledger_entries (transaction_id, wallet_account_id, entry_type, amount_paise)
    VALUES (v_transaction_id, v_wallet_id, 'CREDIT', v_initial_balance);

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_created_virtual_upi ON auth.users;
CREATE TRIGGER on_auth_user_created_virtual_upi
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_virtual_upi_user();

-- Ledger rows are append-only; corrections must use compensating entries.
CREATE OR REPLACE FUNCTION virtual_upi_private.reject_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    RAISE EXCEPTION 'LEDGER_ENTRIES_ARE_IMMUTABLE';
END;
$function$;

CREATE TRIGGER ledger_entries_immutable
BEFORE UPDATE OR DELETE ON public.ledger_entries
FOR EACH ROW
EXECUTE FUNCTION virtual_upi_private.reject_ledger_mutation();

REVOKE ALL ON FUNCTION virtual_upi_private.reject_ledger_mutation() FROM PUBLIC, anon, authenticated, service_role;

-- Restrict trigger function execution to its owner.
REVOKE ALL ON FUNCTION public.handle_new_virtual_upi_user()
FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
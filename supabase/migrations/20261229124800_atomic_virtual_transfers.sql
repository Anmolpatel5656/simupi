BEGIN;

CREATE OR REPLACE FUNCTION public.process_virtual_transfer(
    p_sender_user_id uuid,
    p_receiver_upi_id text,
    p_amount_paise bigint,
    p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_receiver_user_id uuid;
    v_settings record;
    v_sender_wallet public.wallet_accounts%ROWTYPE;
    v_receiver_wallet public.wallet_accounts%ROWTYPE;
    v_existing public.virtual_transactions%ROWTYPE;
    v_transaction_id uuid;
    v_transaction_ref text;
    v_sender_balance_after bigint;
    v_receiver_balance_after bigint;
BEGIN
    IF p_sender_user_id IS NULL OR p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'MISSING_PAYMENT_IDENTITY_OR_IDEMPOTENCY_KEY';
    END IF;

    IF p_receiver_upi_id IS NULL OR length(btrim(p_receiver_upi_id)) = 0 THEN
        RAISE EXCEPTION 'RECEIVER_UPI_ID_REQUIRED';
    END IF;

    SELECT min_transfer_paise, max_transfer_paise INTO v_settings
      FROM virtual_upi_private.app_settings WHERE singleton = true;

    IF p_amount_paise IS NULL
       OR p_amount_paise < v_settings.min_transfer_paise
       OR p_amount_paise > v_settings.max_transfer_paise THEN
        RAISE EXCEPTION 'INVALID_TRANSFER_AMOUNT';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_sender_user_id) THEN
        RAISE EXCEPTION 'SENDER_NOT_FOUND';
    END IF;

    SELECT id INTO v_receiver_user_id
      FROM public.profiles
     WHERE upi_id = lower(btrim(p_receiver_upi_id));

    IF v_receiver_user_id IS NULL THEN
        RAISE EXCEPTION 'RECEIVER_NOT_FOUND';
    END IF;

    IF p_sender_user_id = v_receiver_user_id THEN
        RAISE EXCEPTION 'SELF_TRANSFER_NOT_ALLOWED';
    END IF;

    -- Lock both accounts in stable UUID order to avoid opposite-direction deadlocks.
    PERFORM wa.id
      FROM public.wallet_accounts AS wa
     WHERE wa.user_id IN (p_sender_user_id, v_receiver_user_id)
     ORDER BY wa.id
     FOR UPDATE;

    SELECT * INTO v_sender_wallet
      FROM public.wallet_accounts WHERE user_id = p_sender_user_id;
    SELECT * INTO v_receiver_wallet
      FROM public.wallet_accounts WHERE user_id = v_receiver_user_id;

    IF v_sender_wallet.id IS NULL OR v_receiver_wallet.id IS NULL THEN
        RAISE EXCEPTION 'WALLET_ACCOUNT_NOT_FOUND';
    END IF;

    IF v_sender_wallet.status <> 'ACTIVE' OR v_receiver_wallet.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'WALLET_NOT_ACTIVE';
    END IF;

    -- Sender row locking serializes outgoing requests; recheck idempotency after lock acquisition.
    SELECT * INTO v_existing
      FROM public.virtual_transactions
     WHERE transaction_type = 'TRANSFER'
       AND sender_user_id = p_sender_user_id
       AND idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing.receiver_user_id <> v_receiver_user_id
           OR v_existing.amount_paise <> p_amount_paise THEN
            RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST';
        END IF;

        RETURN jsonb_build_object(
            'transaction_id', v_existing.id,
            'transaction_ref', v_existing.transaction_ref,
            'amount_paise', v_existing.amount_paise,
            'status', v_existing.status,
            'sender_balance_after_paise', v_existing.sender_balance_after_paise,
            'receiver_balance_after_paise', v_existing.receiver_balance_after_paise,
            'duplicate_request', true
        );
    END IF;

    IF v_sender_wallet.balance_paise < p_amount_paise THEN
        RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
    END IF;

    v_transaction_ref := 'TXN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));

    INSERT INTO public.virtual_transactions (
        transaction_ref, transaction_type, sender_user_id, receiver_user_id,
        amount_paise, status, idempotency_key
    )
    VALUES (
        v_transaction_ref, 'TRANSFER', p_sender_user_id, v_receiver_user_id,
        p_amount_paise, 'PROCESSING', p_idempotency_key
    )
    RETURNING id INTO v_transaction_id;

    UPDATE public.wallet_accounts
       SET balance_paise = balance_paise - p_amount_paise,
           updated_at = clock_timestamp()
     WHERE id = v_sender_wallet.id
     RETURNING balance_paise INTO v_sender_balance_after;

    UPDATE public.wallet_accounts
       SET balance_paise = balance_paise + p_amount_paise,
           updated_at = clock_timestamp()
     WHERE id = v_receiver_wallet.id
     RETURNING balance_paise INTO v_receiver_balance_after;

    INSERT INTO public.ledger_entries (transaction_id, wallet_account_id, entry_type, amount_paise)
    VALUES
        (v_transaction_id, v_sender_wallet.id, 'DEBIT', p_amount_paise),
        (v_transaction_id, v_receiver_wallet.id, 'CREDIT', p_amount_paise);

    UPDATE public.virtual_transactions
       SET status = 'SUCCESS',
           sender_balance_after_paise = v_sender_balance_after,
           receiver_balance_after_paise = v_receiver_balance_after
     WHERE id = v_transaction_id;

    RETURN jsonb_build_object(
        'transaction_id', v_transaction_id,
        'transaction_ref', v_transaction_ref,
        'amount_paise', p_amount_paise,
        'status', 'SUCCESS',
        'sender_balance_after_paise', v_sender_balance_after,
        'receiver_balance_after_paise', v_receiver_balance_after,
        'duplicate_request', false
    );
END;
$function$;

-- Payment execution is exclusively available to the trusted backend.
REVOKE ALL ON FUNCTION public.process_virtual_transfer(uuid, text, bigint, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.process_virtual_transfer(uuid, text, bigint, uuid)
TO service_role;
COMMIT;
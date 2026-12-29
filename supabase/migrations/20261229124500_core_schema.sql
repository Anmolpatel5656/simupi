BEGIN;

-- This schema is intentionally excluded from the Supabase Data API.
CREATE SCHEMA virtual_upi_private;
REVOKE ALL ON SCHEMA virtual_upi_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE virtual_upi_private.app_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    initial_balance_paise bigint NOT NULL DEFAULT 1000000 CHECK (initial_balance_paise >= 0),
    min_transfer_paise bigint NOT NULL DEFAULT 1 CHECK (min_transfer_paise > 0),
    max_transfer_paise bigint NOT NULL DEFAULT 500000 CHECK (max_transfer_paise >= min_transfer_paise),
    max_pin_attempts integer NOT NULL DEFAULT 5 CHECK (max_pin_attempts > 0),
    pin_lockout_minutes integer NOT NULL DEFAULT 15 CHECK (pin_lockout_minutes > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO virtual_upi_private.app_settings (singleton) VALUES (true);

CREATE TABLE public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
    username text NOT NULL UNIQUE,
    mobile_number text NOT NULL UNIQUE,
    upi_id text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profiles_username_format CHECK (
        username = lower(username) AND username ~ '^[a-z0-9_]{3,24}$'
    ),
    CONSTRAINT profiles_mobile_format CHECK (mobile_number ~ '^[0-9]{10}$'),
    CONSTRAINT profiles_upi_format CHECK (
        upi_id = lower(upi_id) AND upi_id = username || '@dummyupi'
    )
);

CREATE TABLE public.wallet_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT,
    balance_paise bigint NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
    currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'CLOSED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.virtual_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_ref text NOT NULL UNIQUE,
    transaction_type text NOT NULL CHECK (transaction_type IN ('INITIAL_CREDIT', 'TRANSFER')),
    sender_user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    receiver_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    status text NOT NULL CHECK (status IN ('PROCESSING', 'SUCCESS')),
    idempotency_key uuid,
    sender_balance_after_paise bigint CHECK (sender_balance_after_paise IS NULL OR sender_balance_after_paise >= 0),
    receiver_balance_after_paise bigint CHECK (receiver_balance_after_paise IS NULL OR receiver_balance_after_paise >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT virtual_transactions_kind_check CHECK (
        (transaction_type = 'INITIAL_CREDIT'
            AND sender_user_id IS NULL
            AND idempotency_key IS NULL
            AND status = 'SUCCESS')
        OR
        (transaction_type = 'TRANSFER'
            AND sender_user_id IS NOT NULL
            AND sender_user_id <> receiver_user_id
            AND idempotency_key IS NOT NULL)
    )
);

CREATE UNIQUE INDEX virtual_transactions_sender_idempotency_uidx
    ON public.virtual_transactions (sender_user_id, idempotency_key)
    WHERE transaction_type = 'TRANSFER';

CREATE INDEX virtual_transactions_sender_created_idx
    ON public.virtual_transactions (sender_user_id, created_at DESC)
    WHERE sender_user_id IS NOT NULL;

CREATE INDEX virtual_transactions_receiver_created_idx
    ON public.virtual_transactions (receiver_user_id, created_at DESC);

CREATE TABLE public.ledger_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id uuid NOT NULL REFERENCES public.virtual_transactions(id) ON DELETE RESTRICT,
    wallet_account_id uuid NOT NULL REFERENCES public.wallet_accounts(id) ON DELETE RESTRICT,
    entry_type text NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT')),
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ledger_entries_one_kind_per_account UNIQUE (transaction_id, wallet_account_id, entry_type)
);

CREATE INDEX ledger_entries_account_created_idx
    ON public.ledger_entries (wallet_account_id, created_at DESC);

CREATE TABLE virtual_upi_private.upi_credentials (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
    pin_hash text NOT NULL,
    failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until timestamptz,
    pin_set_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT upi_credentials_argon2id CHECK (left(pin_hash, 10) = '$argon2id$')
);

-- The existing ensure_rls event trigger also enables RLS on public tables.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.virtual_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

COMMIT;

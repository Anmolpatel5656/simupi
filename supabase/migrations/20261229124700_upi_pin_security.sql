BEGIN;

CREATE OR REPLACE FUNCTION public.store_upi_pin_hash(p_user_id uuid, p_pin_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_inserted integer;
BEGIN
    IF p_user_id IS NULL OR p_pin_hash IS NULL OR left(p_pin_hash, 10) <> '$argon2id$' THEN
        RAISE EXCEPTION 'INVALID_PIN_HASH';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
        RAISE EXCEPTION 'USER_PROFILE_NOT_FOUND';
    END IF;

    INSERT INTO virtual_upi_private.upi_credentials (user_id, pin_hash)
    VALUES (p_user_id, p_pin_hash)
    ON CONFLICT (user_id) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_upi_pin_auth_state(p_user_id uuid)
RETURNS TABLE (pin_hash text, failed_attempts integer, locked_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
    RETURN QUERY
    SELECT c.pin_hash, c.failed_attempts, c.locked_until
      FROM virtual_upi_private.upi_credentials AS c
     WHERE c.user_id = p_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_upi_pin_failure(p_user_id uuid)
RETURNS TABLE (failed_attempts integer, locked_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_current_attempts integer;
    v_current_lock timestamptz;
    v_max_attempts integer;
    v_lockout_minutes integer;
    v_new_attempts integer;
    v_new_lock timestamptz;
BEGIN
    SELECT max_pin_attempts, pin_lockout_minutes
      INTO v_max_attempts, v_lockout_minutes
      FROM virtual_upi_private.app_settings
     WHERE singleton = true;

    SELECT c.failed_attempts, c.locked_until
      INTO v_current_attempts, v_current_lock
      FROM virtual_upi_private.upi_credentials AS c
     WHERE c.user_id = p_user_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'UPI_PIN_NOT_CONFIGURED';
    END IF;

    IF v_current_lock IS NOT NULL AND v_current_lock > clock_timestamp() THEN
        RETURN QUERY SELECT v_current_attempts, v_current_lock;
        RETURN;
    END IF;

    IF v_current_lock IS NOT NULL AND v_current_lock <= clock_timestamp() THEN
        v_current_attempts := 0;
    END IF;

    v_new_attempts := v_current_attempts + 1;
    v_new_lock := CASE
        WHEN v_new_attempts >= v_max_attempts
        THEN clock_timestamp() + make_interval(mins => v_lockout_minutes)
        ELSE NULL
    END;

    UPDATE virtual_upi_private.upi_credentials
       SET failed_attempts = v_new_attempts,
           locked_until = v_new_lock,
           updated_at = clock_timestamp()
     WHERE user_id = p_user_id;

    RETURN QUERY SELECT v_new_attempts, v_new_lock;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_upi_pin_failures(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_updated integer;
BEGIN
    UPDATE virtual_upi_private.upi_credentials
       SET failed_attempts = 0,
           locked_until = NULL,
           updated_at = clock_timestamp()
     WHERE user_id = p_user_id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated = 1;
END;
$function$;

-- Restrict PIN security functions from their first committed migration.
REVOKE ALL ON FUNCTION public.store_upi_pin_hash(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_upi_pin_auth_state(uuid)
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_upi_pin_failure(uuid)
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reset_upi_pin_failures(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.store_upi_pin_hash(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_upi_pin_auth_state(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_upi_pin_failure(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_upi_pin_failures(uuid) TO service_role;
COMMIT;
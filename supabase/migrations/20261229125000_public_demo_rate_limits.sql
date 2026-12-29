BEGIN;

CREATE TABLE IF NOT EXISTS virtual_upi_private.api_rate_limits (
    bucket_key text PRIMARY KEY,
    window_started_at timestamptz NOT NULL,
    request_count integer NOT NULL CHECK (request_count >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE virtual_upi_private.api_rate_limits FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.consume_demo_rate_limit(
    p_bucket_key text,
    p_limit integer,
    p_window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_count integer;
    v_started_at timestamptz;
    v_now timestamptz := clock_timestamp();
BEGIN
    IF p_bucket_key IS NULL OR length(p_bucket_key) <> 64
       OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000
       OR p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
        RAISE EXCEPTION 'INVALID_RATE_LIMIT_ARGUMENTS';
    END IF;

    INSERT INTO virtual_upi_private.api_rate_limits AS current_limit
        (bucket_key, window_started_at, request_count, updated_at)
    VALUES (p_bucket_key, v_now, 1, v_now)
    ON CONFLICT (bucket_key) DO UPDATE
       SET window_started_at = CASE
             WHEN current_limit.window_started_at + make_interval(secs => p_window_seconds) <= v_now
             THEN v_now ELSE current_limit.window_started_at END,
           request_count = CASE
             WHEN current_limit.window_started_at + make_interval(secs => p_window_seconds) <= v_now
             THEN 1 ELSE current_limit.request_count + 1 END,
           updated_at = v_now
    RETURNING request_count, window_started_at
         INTO v_count, v_started_at;

    -- Opportunistic cleanup keeps expired IP buckets from growing forever.
    DELETE FROM virtual_upi_private.api_rate_limits
     WHERE updated_at < v_now - interval '2 days';

    RETURN v_count <= p_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_demo_rate_limit(text, integer, integer)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_demo_rate_limit(text, integer, integer)
    TO service_role;

COMMIT;

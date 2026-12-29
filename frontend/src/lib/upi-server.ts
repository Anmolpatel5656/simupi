import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { createHmac } from 'node:crypto';

const URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SECRET = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!;
const COOKIE = 'virtual_upi_session';

export function adminClient(): SupabaseClient {
  if (!URL || !SECRET) throw new Error('Supabase server environment is incomplete.');
  return createClient(URL, SECRET, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export function publicAuthClient(): SupabaseClient {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!URL || !key) throw new Error('Supabase public environment is incomplete.');
  return createClient(URL, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export async function saveSession(access_token: string, refresh_token: string, _expires_in = 3600) {
  const jar = await cookies();
  // Keep the refresh token available after the short-lived access token expires.
  jar.set(COOKIE, JSON.stringify({ access_token, refresh_token }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.set(COOKIE, '', {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', path: '/', maxAge: 0,
  });
}

export async function authenticatedUser() {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as { access_token: string; refresh_token: string };
    const { data, error } = await adminClient().auth.getUser(session.access_token);
    if (!error && data.user) return { user: data.user, accessToken: session.access_token };
    if (session.refresh_token) {
      const { data: refreshed, error: refreshError } =
        await publicAuthClient().auth.refreshSession({ refresh_token: session.refresh_token });
      if (!refreshError && refreshed.session && refreshed.user) {
        await saveSession(
          refreshed.session.access_token,
          refreshed.session.refresh_token,
          refreshed.session.expires_in,
        );
        return { user: refreshed.user, accessToken: refreshed.session.access_token };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function pinInput(pin: string) {
  const pepperText = process.env.UPI_PIN_PEPPER;
  if (!pepperText) throw new Error('UPI_PIN_PEPPER is not configured.');
  const pepper = Buffer.from(pepperText, 'base64');
  if (pepper.length < 32) throw new Error('UPI_PIN_PEPPER must decode to at least 32 bytes.');
  return createHmac('sha256', pepper).update(pin, 'utf8').digest();
}

function rateLimitDigest(value: string) {
  const secret = process.env.RATE_LIMIT_SECRET;
  if (!secret || Buffer.from(secret, 'base64').length < 32) {
    throw new Error('RATE_LIMIT_SECRET must be base64 and decode to at least 32 bytes.');
  }
  return createHmac('sha256', Buffer.from(secret, 'base64')).update(value).digest('hex');
}

function clientAddress(request: Request) {
  // Netlify supplies this header from the connecting client. Do not trust a
  // client-supplied X-Forwarded-For value in production.
  const netlifyIp = request.headers.get('x-nf-client-connection-ip');
  if (netlifyIp) return netlifyIp.trim();
  if (process.env.NODE_ENV !== 'production') {
    return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
  }
  return 'unknown';
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new globalThis.URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export async function enforceRateLimit(
  request: Request,
  route: 'register' | 'login' | 'transfer',
  limit: number,
  windowSeconds: number,
  subject?: string,
) {
  const ip = clientAddress(request);
  const rawKey = `${route}:${ip}:${subject || 'ip'}`;
  const bucketKey = rateLimitDigest(rawKey);
  const { data, error } = await adminClient().rpc('consume_demo_rate_limit', {
    p_bucket_key: bucketKey,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error('Rate limiting is temporarily unavailable.');
  return data === true;
}

export async function readJsonBody(request: Request, maxBytes = 8192) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error('Content-Type must be application/json.');
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) throw new Error('Request body is too large.');
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('Request body is too large.');
  return JSON.parse(text);
}

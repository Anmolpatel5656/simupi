import { NextResponse } from 'next/server';
import {
  adminClient, assertSameOrigin, enforceRateLimit,
  publicAuthClient, readJsonBody, saveSession,
} from '../../../../lib/upi-server';

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    if (!(await enforceRateLimit(req, 'login', 10, 15 * 60))) {
      return NextResponse.json({ error: 'Too many sign-in attempts. Try again later.' }, { status: 429 });
    }
    const body = await readJsonBody(req);
    const value = String(body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!value || !password || password.length > 128) {
      return NextResponse.json({ error: 'Enter your username/mobile number and password.' }, { status: 400 });
    }
    const column = /^\d{10}$/.test(value) ? 'mobile_number' : 'username';
    const { data: profile, error } = await adminClient().from('profiles')
      .select('username').eq(column, value).maybeSingle();
    if (error || !profile) {
      return NextResponse.json({ error: 'Invalid username/mobile number or password.' }, { status: 401 });
    }
    const { data, error: authError } = await publicAuthClient().auth.signInWithPassword({
      email: `${profile.username}@users.virtualupi.test`, password,
    });
    if (authError || !data.session) {
      return NextResponse.json({ error: 'Invalid username/mobile number or password.' }, { status: 401 });
    }
    await saveSession(data.session.access_token, data.session.refresh_token, data.session.expires_in);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 });
  }
}

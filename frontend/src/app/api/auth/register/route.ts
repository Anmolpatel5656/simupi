import { NextResponse } from 'next/server';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import {
  adminClient, assertSameOrigin, enforceRateLimit, pinInput,
  publicAuthClient, readJsonBody, saveSession,
} from '../../../../lib/upi-server';

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    if (!(await enforceRateLimit(req, 'register', 3, 60 * 60))) {
      return NextResponse.json({ error: 'Registration limit reached. Try again later.' }, { status: 429 });
    }
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim().toLowerCase();
    const mobile = String(body.mobile_number || '').replace(/\D/g, '');
    const password = String(body.password || '');
    const pin = String(body.pin || '');
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return NextResponse.json({ error: 'Username must be 3–24 characters (letters, numbers or underscore).' }, { status: 400 });
    if (!/^\d{10}$/.test(mobile)) return NextResponse.json({ error: 'Enter a valid 10-digit dummy mobile number.' }, { status: 400 });
    if (password.length < 10 || password.length > 128) return NextResponse.json({ error: 'Password must contain 10–128 characters.' }, { status: 400 });
    if (!/^\d{4}$/.test(pin)) return NextResponse.json({ error: 'UPI PIN must be exactly 4 digits.' }, { status: 400 });

    const admin = adminClient();
    const email = `${username}@users.virtualupi.test`;
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { username, mobile_number: mobile },
    });
    if (error || !data.user) {
      return NextResponse.json({ error: 'Could not create account. Check the username/mobile number or try again.' }, { status: 409 });
    }

    const hash = await argon2.hash(pinInput(pin), {
      type: argon2.argon2id, memoryCost: 65536, timeCost: 3,
      parallelism: 1, hashLength: 32, salt: randomBytes(16),
    });
    const { error: pinError } = await admin.rpc('store_upi_pin_hash', {
      p_user_id: data.user.id, p_pin_hash: hash,
    });
    if (pinError) {
      // Do not expose the SQL error. The Auth account exists and needs operator
      // recovery; never pretend registration completed.
      return NextResponse.json({
        error: 'Account creation started, but PIN setup did not complete. Please contact the demo administrator before trying to register again.',
      }, { status: 503 });
    }

    const { data: auth, error: loginError } = await publicAuthClient().auth.signInWithPassword({ email, password });
    if (loginError || !auth.session) {
      return NextResponse.json({ error: 'Account created. Please sign in.' }, { status: 201 });
    }
    await saveSession(auth.session.access_token, auth.session.refresh_token, auth.session.expires_in);
    return NextResponse.json({ ok: true, message: 'Account created', profile: {
      username, mobile_number: mobile, upi_id: `${username}@dummyupi`,
    } }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Registration could not be completed. Please try again later.' }, { status: 503 });
  }
}

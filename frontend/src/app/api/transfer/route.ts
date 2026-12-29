import { NextResponse } from 'next/server';
import argon2 from 'argon2';
import { adminClient, assertSameOrigin, authenticatedUser, enforceRateLimit, pinInput, readJsonBody } from '../../../lib/upi-server';

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    const auth = await authenticatedUser();
    if (!auth) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });

    if (!(await enforceRateLimit(req, 'transfer', 20, 10 * 60, auth.user.id))) {
      return NextResponse.json({ error: 'Transfer request limit reached. Try again later.' }, { status: 429 });
    }
    const body = await readJsonBody(req);
    const receiver = String(body.receiver_upi_id || '').trim().toLowerCase();
    const amount = Number(body.amount);
    const pin = String(body.pin || '');
    const idempotencyKey = String(body.idempotency_key || '');
    if (!/^[a-z0-9_]{3,24}@dummyupi$/.test(receiver)) return NextResponse.json({ error: 'Enter a valid @dummyupi recipient.' }, { status: 400 });
    if (!Number.isFinite(amount) || !Number.isInteger(amount * 100) || amount <= 0 || amount > 5000) return NextResponse.json({ error: 'Transfer amount must be between ₹0.01 and ₹5,000.' }, { status: 400 });
    if (!/^\d{4}$/.test(pin)) return NextResponse.json({ error: 'Enter your 4-digit UPI PIN.' }, { status: 400 });
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return NextResponse.json({ error: 'Invalid payment request identifier. Restart the payment.' }, { status: 400 });
    }

    const db = adminClient();
    const { data: states, error: stateError } = await db.rpc('get_upi_pin_auth_state', { p_user_id: auth.user.id });
    if (stateError || !states?.[0]) return NextResponse.json({ error: 'UPI PIN is not configured for this account.' }, { status: 400 });
    const state = states[0];
    if (state.locked_until && new Date(state.locked_until).getTime() > Date.now()) {
      return NextResponse.json({ error: 'UPI PIN is temporarily locked. Try again later.' }, { status: 423 });
    }
    const valid = await argon2.verify(state.pin_hash, pinInput(pin));
    if (!valid) {
      const { data: failure, error } = await db.rpc('record_upi_pin_failure', { p_user_id: auth.user.id });
      if (error) return NextResponse.json({ error: 'PIN verification is temporarily unavailable.' }, { status: 503 });
      const attempts = failure?.[0]?.failed_attempts;
      return NextResponse.json({
        error: attempts >= 5 ? 'Too many incorrect PIN attempts. Your PIN is locked for 15 minutes.' : 'Incorrect UPI PIN.',
      }, { status: 401 });
    }
    const { error: resetError } = await db.rpc('reset_upi_pin_failures', { p_user_id: auth.user.id });
    if (resetError) return NextResponse.json({ error: 'PIN verification is temporarily unavailable.' }, { status: 503 });

    const { data, error } = await db.rpc('process_virtual_transfer', {
      p_sender_user_id: auth.user.id,
      p_receiver_upi_id: receiver,
      p_amount_paise: Math.round(amount * 100),
      p_idempotency_key: idempotencyKey,
    });
    if (error) return NextResponse.json({ error: 'Transfer could not be completed. Verify the details and current balance.' }, { status: 400 });
    return NextResponse.json({ ok: true, result: data });
  } catch {
    return NextResponse.json({ error: 'Transfer service is temporarily unavailable.' }, { status: 503 });
  }
}

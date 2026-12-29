import { NextResponse } from 'next/server';
import { assertSameOrigin, clearSession } from '../../../../lib/upi-server';

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  await clearSession();
  return NextResponse.json({ ok: true });
}

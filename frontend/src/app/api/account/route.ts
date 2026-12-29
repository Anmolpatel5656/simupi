import { NextResponse } from 'next/server';
import { adminClient, authenticatedUser } from '../../../lib/upi-server';
export async function GET() {
  const auth = await authenticatedUser();
  if (!auth) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  const db = adminClient();
  const [{ data: profile, error: pErr }, { data: wallet, error: wErr }, { data: txs, error: tErr }] = await Promise.all([
    db.from('profiles').select('id,username,mobile_number,upi_id,created_at').eq('id', auth.user.id).single(),
    db.from('wallet_accounts').select('balance_paise,currency,status').eq('user_id', auth.user.id).single(),
    db.from('virtual_transactions').select('id,transaction_ref,transaction_type,sender_user_id,receiver_user_id,amount_paise,status,created_at').or(`sender_user_id.eq.${auth.user.id},receiver_user_id.eq.${auth.user.id}`).order('created_at', { ascending: false }).limit(100),
  ]);
  if (pErr || wErr || tErr || !profile || !wallet) return NextResponse.json({ error: 'Could not load account data.' }, { status: 500 });
  const otherIds = [...new Set((txs || []).map(t => t.sender_user_id === auth.user.id ? t.receiver_user_id : t.sender_user_id).filter(Boolean))];
  const { data: others } = otherIds.length ? await db.from('profiles').select('id,username,upi_id').in('id', otherIds) : { data: [] as any[] };
  const counterpart = new Map((others || []).map(p => [p.id, p]));
  const transactions = (txs || []).map(t => {
    const sent = t.sender_user_id === auth.user.id;
    const other = counterpart.get(sent ? t.receiver_user_id : t.sender_user_id);
    return { id: t.transaction_ref, transactionId: t.id, name: other?.username || (t.transaction_type === 'INITIAL_CREDIT' ? 'Welcome credit' : 'Unknown account'), upi: other?.upi_id || 'system@dummyupi', amount: Number(t.amount_paise) / 100, date: t.created_at, status: t.status === 'SUCCESS' ? 'Success' : 'Pending', type: sent ? 'sent' : 'received' };
  });
  return NextResponse.json({ profile, wallet: { ...wallet, balance: Number(wallet.balance_paise) / 100 }, transactions });
}

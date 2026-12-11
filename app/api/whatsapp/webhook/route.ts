import { db, json, readBounded } from '../../../../lib/momo-server';
import { whatsappSettings } from '../../../../lib/whatsapp';
import { acceptPhoneVerification } from '../../../../lib/phone-verification';
export async function GET(req: Request) {
  const e = whatsappSettings(),
    q = new URL(req.url).searchParams;
  if (
    !e.WHATSAPP_VERIFY_TOKEN ||
    q.get('hub.mode') !== 'subscribe' ||
    q.get('hub.verify_token') !== e.WHATSAPP_VERIFY_TOKEN
  )
    return new Response('Verification failed', { status: 403 });
  return new Response(q.get('hub.challenge') || '', { headers: { 'Content-Type': 'text/plain' } });
}
export async function POST(req: Request) {
  try {
    const e = whatsappSettings();
    if (!e.WHATSAPP_APP_SECRET || !e.WHATSAPP_PHONE_NUMBER_ID)
      return json({ error: 'Webhook is not configured.' }, 503);
    const raw = await readBounded(req, 1000000),
      signature = req.headers.get('x-hub-signature-256');
    if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature))
      return json({ error: 'Invalid signature' }, 403);
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(e.WHATSAPP_APP_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const hex = signature.slice(7),
      bytes = new Uint8Array(hex.match(/../g)!.map((x) => parseInt(x, 16)));
    if (!(await crypto.subtle.verify('HMAC', key, bytes, raw)))
      return json({ error: 'Invalid signature' }, 403);
    const body = JSON.parse(new TextDecoder().decode(raw));
    if (body.object !== 'whatsapp_business_account') return json({ ok: true });
    for (const entry of body.entry || [])
      for (const change of entry.changes || []) {
        const value = change.value;
        if (
          change.field !== 'messages' ||
          value?.metadata?.phone_number_id !== e.WHATSAPP_PHONE_NUMBER_ID
        )
          continue;
        for (const status of value.statuses || []) {
          if (!['sent', 'delivered', 'read', 'failed'].includes(status.status)) continue;
          const d = await db()
            .prepare('SELECT status FROM deliveries WHERE message_id=?')
            .bind(status.id)
            .first<{ status: string }>();
          if (!d || ['withdrawn', 'cancelled'].includes(d.status)) continue;
          const rank: Record<string, number> = {
            sending: 0,
            accepted: 1,
            sent: 2,
            delivered: 3,
            read: 4,
            failed: 1,
            unknown: 0,
          };
          if (status.status === 'failed' && ['delivered', 'read'].includes(d.status)) continue;
          if (status.status !== 'failed' && (rank[status.status] || 0) < (rank[d.status] || 0))
            continue;
          await db()
            .prepare('UPDATE deliveries SET status=?,error=?,updated=? WHERE message_id=?')
            .bind(
              status.status,
              status.status === 'failed'
                ? 'Delivery failed at WhatsApp. Check the provider console.'
                : null,
              Date.now(),
              status.id,
            )
            .run();
        }
        for (const m of value.messages || []) {
          const text = m.type === 'text' ? m.text?.body : m.type === 'button' ? m.button?.text : '';
          await acceptPhoneVerification(m.from, text);
          if (
            typeof text === 'string' &&
            /^(stop|unsubscribe|cancel|quit)$/i.test(text.trim()) &&
            /^\d{8,15}$/.test(m.from || '')
          ) {
            const phone = '+' + m.from;
            await db().batch([
              db()
                .prepare(
                  "UPDATE deliveries SET status='withdrawn',updated=? WHERE user_id IN (SELECT user_id FROM invites WHERE phone=?)",
                )
                .bind(Date.now(), phone),
              db().prepare('DELETE FROM phone_verifications WHERE phone=?').bind(phone),
              db().prepare('DELETE FROM invites WHERE phone=?').bind(phone),
            ]);
          }
        }
      }
    return json({ ok: true });
  } catch {
    return json({ error: 'Webhook could not be processed.' }, 500);
  }
}

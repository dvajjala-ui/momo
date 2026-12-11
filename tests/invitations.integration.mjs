// Disposable Worker/D1 tests. Every outbound request is intercepted; no real recipients.
import { fileURLToPath } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, realpathSync, readdirSync } from 'node:fs';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const { Miniflare } = createRequire(realpathSync(root + '/node_modules/wrangler/package.json'))(
  'miniflare',
);
const provider = process.env.MOMO_EMAIL_TEST_PROVIDER || 'resend';
const sent = [];
let mode = 'ok',
  duringSend = null;
const hostPasscode = 'disposable-host-passcode-123';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const tokenFor = (user) => hash('seat:' + user);
const userIdFor = (user) => 'm_' + hash('member:' + tokenFor(user)).slice(0, 32);
const cookieFor = (user) =>
  user
    ? `momo_sid=${tokenFor(user)}` +
      (user === 'host' ? `; momo_host=${hash('host:' + hostPasscode + ':' + tokenFor(user))}` : '')
    : '';
const memberDbId = userIdFor('member');
const translateIds = (data) =>
  data && typeof data === 'object'
    ? Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          key === 'userId' && typeof value === 'string' ? userIdFor(value) : value,
        ]),
      )
    : data;
const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: root + '/dist/server/index.js' },
    ...readdirSync(root + '/dist/server', { recursive: true })
      .filter((p) => p.endsWith('.js') && p !== 'index.js')
      .map((p) => ({ type: 'ESModule', path: root + '/dist/server/' + p })),
  ],
  modulesRoot: root + '/dist/server',
  modulesRules: [{ type: 'ESModule', include: ['**/*.js', '**/*.mjs'] }],
  compatibilityDate: '2026-05-15',
  compatibilityFlags: ['nodejs_compat'],
  d1Databases: ['DB'],
  bindings: {
    HOST_PASSCODE: hostPasscode,
    ADMIN_USERNAME: 'momo',
    EMAIL_PROVIDER: provider,
    GMAIL_CLIENT_ID: 'fake-client',
    GMAIL_CLIENT_SECRET: 'fake-secret',
    GMAIL_REFRESH_TOKEN: 'fake-refresh',
    GMAIL_SENDER: 'sender@example.test',
    RESEND_API_KEY: 'local-fake-key',
    EMAIL_FROM: 'Momo <hello@example.test>',
    EMAIL_PUBLIC_URL: 'https://momo.test',
    EMAIL_SENDING_ENABLED: 'true',
    WHATSAPP_APP_SECRET: 'local-secret',
    WHATSAPP_VERIFY_TOKEN: 'local-token',
    WHATSAPP_PHONE_NUMBER_ID: '123456789',
    WHATSAPP_VERIFICATION_NUMBER: '+12025550999',
    WHATSAPP_WEBHOOK_PUBLIC: 'true',
    WHATSAPP_PHONE_VERIFICATION_READY: 'true',
    WHATSAPP_ACCESS_TOKEN: 'fake-token',
    WHATSAPP_GRAPH_VERSION: 'v25.0',
    WHATSAPP_TEMPLATE_NAME: 'local_template',
    WHATSAPP_TEMPLATE_LANGUAGE: 'en',
  },
  outboundService: async (req) => {
    const url = new URL(req.url);
    if (url.hostname === 'oauth2.googleapis.com') {
      const body = await req.text();
      assert(
        'Google refresh stays server-side',
        body.includes('grant_type=refresh_token') && body.includes('refresh_token=fake-refresh'),
      );
      return Response.json({
        access_token: 'fake-access',
        scope: 'openid email https://www.googleapis.com/auth/gmail.send',
      });
    }
    if (url.hostname === 'openidconnect.googleapis.com')
      return Response.json({
        email: mode === 'wrong-sender' ? 'other@example.test' : 'sender@example.test',
        email_verified: true,
      });
    if (!['api.resend.com', 'gmail.googleapis.com', 'graph.facebook.com'].includes(url.hostname))
      throw Error('Unexpected outbound request: ' + url.origin);
    let data = await req.json(),
      gmailKey = null;
    if (url.hostname === 'gmail.googleapis.com') {
      const raw = Buffer.from(data.raw, 'base64url').toString('utf8');
      assert(
        'Gmail MIME uses exact authorized sender',
        raw.startsWith('From: Momo <sender@example.test>'),
      );
      const parts = [
        ...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g),
      ].map((p) => Buffer.from(p[1].replace(/\s/g, ''), 'base64').toString('utf8'));
      gmailKey = raw.match(/Message-ID: <([^>]+)/)[1];
      data = { to: [raw.match(/To: ([^\r]+)/)[1]], text: parts[0], html: parts[1] };
    }
    if (
      ['api.resend.com', 'gmail.googleapis.com'].includes(url.hostname) &&
      (!data.to.every((to) => to.endsWith('@example.test')) || data.to.length !== 1)
    )
      throw Error('Unsafe test recipient');
    if (url.hostname === 'graph.facebook.com' && data.to !== '12025550123')
      throw Error('Unsafe WhatsApp test recipient');
    sent.push({ data, key: gmailKey || req.headers.get('idempotency-key'), host: url.hostname });
    if (duringSend) {
      const callback = duringSend;
      duringSend = null;
      await callback();
    }
    if (mode === 'throw') throw Error('Simulated network failure');
    if (mode === 'reject') return Response.json({ message: 'rejected' }, { status: 422 });
    if (mode === 'no-id') return Response.json({});
    return url.hostname !== 'graph.facebook.com'
      ? Response.json({ id: 'fake-' + sent.length })
      : Response.json({ messages: [{ id: 'wamid.fake-' + sent.length }] });
  },
});
const assert = (name, condition) => {
  if (!condition) throw Error(name);
  console.log('PASS ' + name);
};
try {
  const db = await mf.getD1Database('DB');
  for (const file of readdirSync(root + '/drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    for (const sql of readFileSync(root + '/drizzle/' + file, 'utf8').split(
      '--> statement-breakpoint',
    ))
      if (sql.trim()) await db.prepare(sql).run();
  async function call(
    data,
    user = 'member',
    path = '/api/community',
    origin = 'https://momo.test',
  ) {
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    if (user) headers.Cookie = cookieFor(user);
    const r = await mf.dispatchFetch('https://momo.test' + path, {
      method: data ? 'POST' : 'GET',
      headers,
      body: data ? JSON.stringify(translateIds(data)) : undefined,
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  const requestFor = async (user) =>
    (await call(null, 'host', '/api/community?view=host')).data.emailInvites.find(
      (i) => i.user_id === userIdFor(user),
    );
  const action = async (data, user) => {
    if (
      user === 'host' &&
      data.action === 'emailRequestStatus' &&
      !Object.hasOwn(data, 'requestVersion')
    )
      data = { ...data, requestVersion: (await requestFor(data.userId))?.requestVersion };
    if (user === 'host' && data.action === 'sendEmail' && !Object.hasOwn(data, 'requestVersion')) {
      const preview = (
        await call({ action: 'previewEmail', userId: data.userId, eventId: data.eventId }, user)
      ).data;
      data = {
        ...data,
        requestVersion: preview.requestVersion,
        letterVersion: preview.letterVersion,
      };
    }
    return call(data, user);
  };
  const save = (user, email = user + '@example.test', extra = {}) =>
    action(
      {
        action: 'emailInvite',
        email,
        city: 'Test city',
        consent: true,
        foodTheme: 'menu',
        letterStyle: 'notebook',
        ...extra,
      },
      user,
    );
  const verify = async (user) => {
    assert(
      'confirmation letter accepted',
      (await action({ action: 'verifyEmail' }, user)).status === 200,
    );
    const token = sent.at(-1).data.text.match(/#email-confirm=([a-f0-9]{64})/)[1];
    assert(
      'anonymous inbox confirmation works',
      (await call({ action: 'confirm', token }, null, '/api/email')).status === 200,
    );
    return token;
  };
  await action(
    {
      action: 'event',
      title: 'A <script>tiny</script> plan',
      date: new Date(Date.now() + 7 * 86400000).toISOString(),
      venue: 'Public venue & Test City',
      cost: 'Pay for your own food',
      description: 'Host: Local tester. Ends 8pm. Contact the host. Local only.',
      category: 'Food',
    },
    'host',
  );
  const eventId = (await call(null, null)).data.events[0].id;
  assert('anonymous email save denied', (await save(null, 'none@example.test')).status === 401);
  assert(
    'email consent required',
    (await save('member', 'member@example.test', { consent: false })).status === 400,
  );
  assert(
    'invalid email denied',
    (await save('member', 'a\r\nBcc:someone@example.test')).status === 400,
  );
  assert('email-only request saves', (await save('member')).status === 200);
  assert('saving sends no mail', sent.length === 0);
  const newSeat = await mf.dispatchFetch('https://momo.test/api/session', {
    method: 'POST',
    headers: { Origin: 'https://momo.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'start' }),
  });
  assert('invitation submit can create a device seat', newSeat.status === 200);
  const newSeatCookie = newSeat.headers.get('set-cookie').split(';')[0];
  const newSeatHeaders = {
    Origin: 'https://momo.test',
    'Content-Type': 'application/json',
    Cookie: newSeatCookie,
  };
  const newSeatSave = await mf.dispatchFetch('https://momo.test/api/community', {
    method: 'POST',
    headers: newSeatHeaders,
    body: JSON.stringify({
      action: 'emailInvite',
      email: 'new-seat@example.test',
      city: 'Test city',
      consent: true,
      eventId,
    }),
  });
  assert('new device seat saves invitation without a social profile', newSeatSave.status === 200);
  const newSeatMe = await (
    await mf.dispatchFetch('https://momo.test/api/community?view=me', { headers: newSeatHeaders })
  ).json();
  assert(
    'request retains chosen plan without sending or inventing verification',
    newSeatMe.profile === null &&
      newSeatMe.emailInvite.eventId === eventId &&
      !newSeatMe.emailInvite.verified &&
      sent.length === 0,
  );
  await mf.dispatchFetch('https://momo.test/api/community', {
    method: 'POST',
    headers: newSeatHeaders,
    body: JSON.stringify({ action: 'deleteAccount' }),
  });
  await save('plan-link', 'plan-link@example.test', { eventId });
  await db
    .prepare(
      "INSERT INTO events(id,title,date,venue,cost,description,category,created) VALUES('expired-join-test','Expired plan',?,'Public test venue','Free','Disposable test','Food',1)",
    )
    .bind(new Date(Date.now() - 60000).toISOString())
    .run();
  assert(
    'expired plan cannot replace a saved request',
    (await save('plan-link', 'plan-link@example.test', { eventId: 'expired-join-test' })).status ===
      400,
  );
  assert(
    'missing plan cannot become a general signup',
    (await save('plan-link', 'plan-link@example.test', { eventId: 'missing-plan' })).status === 400,
  );
  const preserved = (await call(null, 'plan-link', '/api/community?view=me')).data.emailInvite;
  assert(
    'rejected plan links preserve original request',
    preserved.eventId === eventId && preserved.status === 'requested',
  );
  const parallelSnapshot = (await requestFor('plan-link')).requestVersion;
  const parallelStatuses = await Promise.all(
    ['reviewed', 'declined'].map((status) =>
      call(
        {
          action: 'emailRequestStatus',
          userId: 'plan-link',
          status,
          requestVersion: parallelSnapshot,
        },
        'host',
      ),
    ),
  );
  assert(
    'concurrent host decisions only apply one snapshot',
    parallelStatuses
      .map((r) => r.status)
      .sort()
      .join(',') === '200,409',
  );
  await action({ action: 'emailRequestStatus', userId: 'plan-link', status: 'confirmed' }, 'host');
  const unverifiedConfirmed = (await call(null, 'plan-link', '/api/community?view=me')).data
    .emailInvite;
  assert(
    'host confirmation never invents inbox proof',
    unverifiedConfirmed.status === 'confirmed' &&
      !unverifiedConfirmed.verified &&
      sent.length === 0,
  );
  let me = (await call(null, 'member', '/api/community?view=me')).data;
  assert(
    'member receipt masks address and hides proof',
    me.emailInvite.maskedEmail === 'm•••@example.test' &&
      !JSON.stringify(me).includes('member@example.test') &&
      !JSON.stringify(me).includes('verify_hash'),
  );
  assert(
    'member cannot preview host letter',
    (await action({ action: 'previewEmail', userId: 'member', eventId })).status === 403,
  );
  assert(
    'unverified recipient cannot be sent',
    (await action({ action: 'sendEmail', userId: 'member', eventId }, 'host')).status === 400 &&
      sent.length === 0,
  );
  const preview = await action({ action: 'previewEmail', userId: 'member', eventId }, 'host');
  assert(
    'letter includes full plan, text and escaped HTML',
    preview.status === 200 &&
      preview.data.html.includes('&lt;script&gt;') &&
      !preview.data.html.includes('<script>') &&
      preview.data.text.includes('Public venue & Test City') &&
      preview.data.text.includes('Full cost: Pay for your own food'),
  );
  assert('preview sends nothing', sent.length === 0);
  const beforeReview = await requestFor('member');
  assert(
    'host gets an opaque request version without consent or proof material',
    /^[a-f0-9]{64}$/.test(beforeReview.requestVersion) &&
      !JSON.stringify(beforeReview).includes('verify_hash') &&
      !JSON.stringify(beforeReview).includes('revision'),
  );
  assert(
    'status changes require a current snapshot',
    (await call({ action: 'emailRequestStatus', userId: 'member', status: 'reviewed' }, 'host'))
      .status === 409,
  );
  assert(
    'general interest cannot be marked as a confirmed place',
    (await action({ action: 'emailRequestStatus', userId: 'member', status: 'confirmed' }, 'host'))
      .status === 400,
  );
  assert('confirmation requested', (await action({ action: 'verifyEmail' })).status === 200);
  const confirmation = sent.at(-1),
    token = confirmation.data.text.match(/#email-confirm=([a-f0-9]{64})/)[1];
  const challenge = await db
    .prepare('SELECT verify_hash FROM email_invites WHERE user_id=?')
    .bind(memberDbId)
    .first();
  assert(
    'confirmation stores only hashed random token',
    challenge.verify_hash !== token && challenge.verify_hash.length === 64,
  );
  assert(
    'provider gets private recipient and idempotency key',
    confirmation.data.to.length === 1 &&
      confirmation.data.to[0] === 'member@example.test' &&
      confirmation.key.startsWith(provider === 'gmail' ? 'verify' : 'verify/'),
  );
  assert(
    'GET scanners cannot confirm',
    (await call(null, null, '/api/email?token=' + token)).status === 405 &&
      (
        await db
          .prepare('SELECT verified_at FROM email_invites WHERE user_id=?')
          .bind(memberDbId)
          .first()
      ).verified_at === null,
  );
  assert(
    'cross-origin confirmation denied',
    (await call({ action: 'confirm', token }, null, '/api/email', 'https://evil.test')).status ===
      403,
  );
  assert(
    'forged token denied',
    (await call({ action: 'confirm', token: 'a'.repeat(64) }, null, '/api/email')).status === 400,
  );
  assert(
    'verification cooldown across requests',
    (await action({ action: 'verifyEmail' })).status === 400 && sent.length === 1,
  );
  assert(
    'confirm without original device login',
    (await call({ action: 'confirm', token }, null, '/api/email')).status === 200,
  );
  assert(
    'confirmation token single use',
    (await call({ action: 'confirm', token }, null, '/api/email')).status === 400,
  );
  assert(
    'unreviewed verified recipient still blocked',
    (await action({ action: 'sendEmail', userId: 'member', eventId }, 'host')).status === 400,
  );
  await action({ action: 'emailRequestStatus', userId: 'member', status: 'reviewed' }, 'host');
  assert(
    'old snapshot cannot overwrite a later host decision',
    (
      await call(
        {
          action: 'emailRequestStatus',
          userId: 'member',
          status: 'declined',
          requestVersion: beforeReview.requestVersion,
        },
        'host',
      )
    ).status === 409,
  );
  assert(
    'send requires a current request snapshot',
    (await call({ action: 'sendEmail', userId: 'member', eventId }, 'host')).status === 409,
  );
  const planPreview = (await action({ action: 'previewEmail', userId: 'member', eventId }, 'host'))
    .data;
  assert(
    'send requires the letter snapshot as well',
    (
      await call(
        {
          action: 'sendEmail',
          userId: 'member',
          eventId,
          requestVersion: planPreview.requestVersion,
        },
        'host',
      )
    ).status === 409,
  );
  await db
    .prepare('UPDATE events SET venue=? WHERE id=?')
    .bind('Changed after preview', eventId)
    .run();
  assert(
    'changed plan requires a fresh preview before sending',
    (
      await call(
        {
          action: 'sendEmail',
          userId: 'member',
          eventId,
          requestVersion: planPreview.requestVersion,
          letterVersion: planPreview.letterVersion,
        },
        'host',
      )
    ).status === 409 && sent.length === 1,
  );
  await db
    .prepare('UPDATE events SET venue=? WHERE id=?')
    .bind('Public venue & Test City', eventId)
    .run();
  assert(
    'host sends reviewed verified letter',
    (await action({ action: 'sendEmail', userId: 'member', eventId }, 'host')).status === 200,
  );
  const invitation = sent.at(-1),
    unsubscribe = invitation.data.text.match(/#email-unsubscribe=([a-f0-9]{64})/)[1];
  assert(
    'letter includes opt-out and durable provider key',
    invitation.key.startsWith(provider === 'gmail' ? 'invite' : 'invite/') &&
      invitation.data.html.includes('#email-unsubscribe='),
  );
  assert(
    'duplicate event send blocked',
    (await action({ action: 'sendEmail', userId: 'member', eventId }, 'host')).status === 400 &&
      sent.length === 2,
  );
  assert(
    'accepted is not falsely called delivered',
    (await call(null, 'member', '/api/community?view=me')).data.emailInvite.deliveryStatus ===
      'accepted',
  );
  assert(
    'anonymous email unsubscribe',
    (await call({ action: 'unsubscribe', token: unsubscribe }, null, '/api/email')).status === 200,
  );
  assert(
    'unsubscribe removes email request',
    (await call(null, 'member', '/api/community?view=me')).data.emailInvite === null,
  );
  assert(
    'unsubscribe updates attempt state',
    (
      await db
        .prepare('SELECT status FROM email_deliveries WHERE user_id=?')
        .bind(memberDbId)
        .first()
    ).status === 'withdrawn',
  );
  assert(
    'old opt-out cannot cancel new consent',
    (await save('member')).status === 200 &&
      (await call({ action: 'unsubscribe', token: unsubscribe }, null, '/api/email')).status ===
        200 &&
      (await call(null, 'member', '/api/community?view=me')).data.emailInvite !== null,
  );
  await save('second-seat', 'member@example.test');
  const resendCount = sent.length;
  assert(
    'recipient throttle spans new device seats',
    (await action({ action: 'verifyEmail' }, 'second-seat')).status === 400 &&
      sent.length === resendCount,
  );
  await db.prepare("UPDATE email_budgets SET last=0 WHERE id LIKE 'verify:%'").run();
  await verify('second-seat');
  await action({ action: 'emailRequestStatus', userId: 'second-seat', status: 'reviewed' }, 'host');
  const duplicateCount = sent.length;
  assert(
    'same inbox deduplicates across device seats',
    (await action({ action: 'sendEmail', userId: 'second-seat', eventId }, 'host')).status ===
      400 && sent.length === duplicateCount,
  );
  await save('change');
  await action({ action: 'verifyEmail' }, 'change');
  const oldCode = sent.at(-1).data.text.match(/#email-confirm=([a-f0-9]{64})/)[1];
  await save('change', 'new-address@example.test');
  assert(
    'changed address invalidates old confirmation',
    (await call({ action: 'confirm', token: oldCode }, null, '/api/email')).status === 400,
  );
  await verify('change');
  await save('change', 'new-address@example.test', { city: 'Another city' });
  assert(
    'same email retains proof',
    (await call(null, 'change', '/api/community?view=me')).data.emailInvite.verified,
  );
  // Same-address edits preserve inbox proof but invalidate every host decision/preview snapshot.
  await action({ action: 'emailRequestStatus', userId: 'change', status: 'reviewed' }, 'host');
  const stalePreview = (await action({ action: 'previewEmail', userId: 'change', eventId }, 'host'))
    .data;
  const sendsBeforeChange = sent.length;
  await save('change', 'new-address@example.test', { city: 'Changed after preview', eventId });
  assert(
    'same-address edit invalidates old letter preview',
    (
      await call(
        {
          action: 'sendEmail',
          userId: 'change',
          eventId,
          requestVersion: stalePreview.requestVersion,
        },
        'host',
      )
    ).status === 409 && sent.length === sendsBeforeChange,
  );
  assert(
    'same-address edit invalidates host decisions',
    (
      await call(
        {
          action: 'emailRequestStatus',
          userId: 'change',
          status: 'confirmed',
          requestVersion: stalePreview.requestVersion,
        },
        'host',
      )
    ).status === 409,
  );
  await action({ action: 'emailRequestStatus', userId: 'change', status: 'confirmed' }, 'host');
  assert(
    'a published plan can be confirmed without inventing email proof',
    (await call(null, 'change', '/api/community?view=me')).data.emailInvite.status === 'confirmed',
  );
  assert(
    'host snapshot includes requested plan title',
    (await requestFor('change')).event_title === 'A <script>tiny</script> plan',
  );
  assert(
    'sending confirmed place succeeds',
    (await action({ action: 'sendEmail', userId: 'change', eventId }, 'host')).status === 200,
  );
  assert(
    'email acceptance preserves a host-confirmed place',
    (await call(null, 'change', '/api/community?view=me')).data.emailInvite.status === 'confirmed',
  );
  assert(
    'confirmed letter agrees with the saved place',
    sent.at(-1).data.text.includes('host has marked your place confirmed') &&
      sent.at(-1).data.html.includes('host has marked your place confirmed'),
  );
  // Do not apply the result of an in-flight send to the person's newly edited request.
  await save('edit-during-send', 'edited@example.test', { eventId });
  await verify('edit-during-send');
  await action(
    { action: 'emailRequestStatus', userId: 'edit-during-send', status: 'reviewed' },
    'host',
  );
  duringSend = async () => {
    await save('edit-during-send', 'edited@example.test', { city: 'New request during send' });
  };
  assert(
    'in-flight provider result is recorded',
    (await action({ action: 'sendEmail', userId: 'edit-during-send', eventId }, 'host')).status ===
      200,
  );
  const editedReceipt = (await call(null, 'edit-during-send', '/api/community?view=me')).data
    .emailInvite;
  assert(
    'in-flight send does not mark a changed request invited',
    editedReceipt.status === 'requested' &&
      editedReceipt.eventId === null &&
      editedReceipt.city === 'New request during send',
  );
  const removedVersion = (await requestFor('edit-during-send')).requestVersion;
  await action({ action: 'withdrawEmail' }, 'edit-during-send');
  assert(
    'withdrawn request cannot be revived by stale host action',
    (
      await call(
        {
          action: 'emailRequestStatus',
          userId: 'edit-during-send',
          status: 'confirmed',
          requestVersion: removedVersion,
        },
        'host',
      )
    ).status === 409,
  );
  await save('expiry');
  await action({ action: 'verifyEmail' }, 'expiry');
  const expired = sent.at(-1).data.text.match(/#email-confirm=([a-f0-9]{64})/)[1];
  await db
    .prepare('UPDATE email_invites SET verify_expires=1 WHERE user_id=?')
    .bind(userIdFor('expiry'))
    .run();
  assert(
    'expired proof denied',
    (await call({ action: 'confirm', token: expired }, null, '/api/email')).status === 400,
  );
  await save('withdraw');
  await action({ action: 'verifyEmail' }, 'withdraw');
  const removed = sent.at(-1).data.text.match(/#email-confirm=([a-f0-9]{64})/)[1];
  await action({ action: 'withdraw' }, 'withdraw');
  assert(
    'withdraw invalidates proof',
    (await call({ action: 'confirm', token: removed }, null, '/api/email')).status === 400,
  );
  await save('no-id');
  await verify('no-id');
  await action({ action: 'emailRequestStatus', userId: 'no-id', status: 'reviewed' }, 'host');
  mode = 'no-id';
  assert(
    'missing provider identifier fails',
    (await action({ action: 'sendEmail', userId: 'no-id', eventId }, 'host')).status === 400,
  );
  mode = 'ok';
  assert(
    'unknown outcome persisted',
    (
      await db
        .prepare('SELECT status FROM email_deliveries WHERE user_id=?')
        .bind(userIdFor('no-id'))
        .first()
    ).status === 'unknown',
  );
  const before = sent.length;
  assert(
    'unknown outcome never retried',
    (await action({ action: 'sendEmail', userId: 'no-id', eventId }, 'host')).status === 400 &&
      sent.length === before,
  );
  await save('race');
  await verify('race');
  await action({ action: 'emailRequestStatus', userId: 'race', status: 'reviewed' }, 'host');
  duringSend = async () => {
    await action({ action: 'withdrawEmail' }, 'race');
  };
  await action({ action: 'sendEmail', userId: 'race', eventId }, 'host');
  assert(
    'withdraw during provider request stays withdrawn',
    (
      await db
        .prepare('SELECT status FROM email_deliveries WHERE user_id=?')
        .bind(userIdFor('race'))
        .first()
    ).status === 'withdrawn' &&
      (await call(null, 'race', '/api/community?view=me')).data.emailInvite === null,
  );
  await action({ action: 'deleteAccount' }, 'no-id');
  assert(
    'account deletion removes email and identity from dedup tombstone',
    !(await db
      .prepare('SELECT user_id FROM email_invites WHERE user_id=?')
      .bind(userIdFor('no-id'))
      .first()) &&
      !(await db
        .prepare('SELECT id FROM email_deliveries WHERE user_id=?')
        .bind(userIdFor('no-id'))
        .first()),
  );
  const day = Math.floor(Date.now() / 86400000);
  await db
    .prepare(
      'INSERT INTO email_budgets(id,count,last) VALUES(?,20,?) ON CONFLICT(id) DO UPDATE SET count=20',
    )
    .bind('all:' + day, Date.now())
    .run();
  await save('limit');
  const n = sent.length;
  assert(
    'pilot daily limit blocks provider call',
    (await action({ action: 'verifyEmail' }, 'limit')).status === 400 && sent.length === n,
  );
  if (provider === 'gmail') {
    await db.prepare('DELETE FROM email_budgets').run();
    await save('wrong-sender');
    mode = 'wrong-sender';
    const count = sent.length;
    assert(
      'wrong Google account cannot send as Momo',
      (await action({ action: 'verifyEmail' }, 'wrong-sender')).status === 400 &&
        sent.length === count,
    );
    mode = 'ok';
  }
  // Future WhatsApp channel: signed incoming proof, no outgoing OTP or real recipient.
  await action({ action: 'invite', phone: '+12025550123', city: 'Test city', consent: true });
  const link = (await action({ action: 'verifyPhone' })).data;
  assert(
    'future phone verification prepares a manual link',
    link.url.startsWith('https://wa.me/12025550999?'),
  );
  const phoneCode = new URL(link.url).searchParams.get('text');
  assert('phone challenge cooldown', (await action({ action: 'verifyPhone' })).status === 400);
  async function webhook(from, text, valid = true, sender = '123456789') {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: sender },
                messages: [{ type: 'text', from, text: { body: text } }],
              },
            },
          ],
        },
      ],
    });
    const signature = createHmac('sha256', valid ? 'local-secret' : 'wrong')
      .update(body)
      .digest('hex');
    const r = await mf.dispatchFetch('https://momo.test/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=' + signature },
      body,
    });
    return r.status;
  }
  await webhook('12025550124', phoneCode);
  assert(
    'wrong phone cannot verify',
    !(await call(null, 'member', '/api/community?view=me')).data.invite.phoneVerified,
  );
  assert('forged phone callback denied', (await webhook('12025550123', phoneCode, false)) === 403);
  await webhook('12025550123', phoneCode, true, 'wrong');
  assert(
    'wrong business sender cannot verify',
    !(await call(null, 'member', '/api/community?view=me')).data.invite.phoneVerified,
  );
  await webhook('12025550123', phoneCode);
  assert(
    'signed ownership proof accepted',
    (await call(null, 'member', '/api/community?view=me')).data.invite.phoneVerified,
  );
  const verifiedAt = (
    await db
      .prepare('SELECT verified_at FROM phone_verifications WHERE user_id=?')
      .bind(memberDbId)
      .first()
  ).verified_at;
  await webhook('12025550123', phoneCode);
  assert(
    'phone proof single use',
    (
      await db
        .prepare('SELECT verified_at FROM phone_verifications WHERE user_id=?')
        .bind(memberDbId)
        .first()
    ).verified_at === verifiedAt,
  );
  await action({ action: 'requestStatus', userId: 'member', status: 'reviewed' }, 'host');
  const ready = await action({ action: 'previewInvitations', eventId }, 'host');
  assert(
    'phone readiness preview counts eligible without sending',
    ready.status === 200 &&
      ready.data.eligible === 1 &&
      !JSON.stringify(ready.data).includes('+12025550123'),
  );
  assert(
    'future reviewed phone send works only against stub',
    (await action({ action: 'sendWhatsApp', userId: 'member', eventId }, 'host')).status === 200,
  );
  const sends = sent.length;
  assert(
    'phone invite deduplicates',
    (await action({ action: 'sendWhatsApp', userId: 'member', eventId }, 'host')).status === 400 &&
      sent.length === sends,
  );
  await action({ action: 'invite', phone: '+12025550124', city: 'Test city', consent: true });
  assert(
    'changed number loses old ownership proof',
    !(await call(null, 'member', '/api/community?view=me')).data.invite.phoneVerified,
  );
  console.log(
    'All invitation tests used local fake providers; no real emails or WhatsApp messages.',
  );
  // A shared timestamp at the page boundary proves the cursor's user-id tie-breaker.
  const overflow = [],
    overflowAt = Date.now() + 100000;
  for (let n = 0; n < 201; n++)
    overflow.push(
      db
        .prepare(
          "INSERT INTO email_invites(user_id,email,city,consent,status,food_theme,letter_style,revision,created,updated) VALUES(?,?,?,'email-weekend-letters-v1:2026-10-09','requested','momo','notebook',?,?,?)",
        )
        .bind(
          'overflow-' + n,
          'overflow-' + n + '@example.test',
          'Test city',
          'private-revision-' + n,
          overflowAt,
          overflowAt,
        ),
    );
  await db.batch(overflow);
  const notebook = await call(null, 'host', '/api/community?view=host');
  assert(
    'bounded inbox reports overflow',
    notebook.status === 200 &&
      notebook.data.emailInvites.length === 200 &&
      notebook.data.emailInvitesTruncated === true &&
      !!notebook.data.nextCursor,
  );
  assert(
    'host request snapshots omit consent proof material',
    !JSON.stringify(notebook.data.emailInvites).includes('private-revision-') &&
      !JSON.stringify(notebook.data.emailInvites).includes('verify_hash'),
  );
  assert(
    'ordinary members cannot read private request notebook',
    (await call(null, 'member', '/api/community?view=host')).status === 403,
  );
  const seen = new Set(notebook.data.emailInvites.map((i) => i.user_id));
  let cursor = notebook.data.nextCursor,
    older = null,
    pages = 1;
  while (cursor) {
    const response = await call(
      null,
      'host',
      '/api/community?view=hostEmailRequests&cursor=' + encodeURIComponent(cursor),
    );
    assert(
      'older request page is host readable',
      response.status === 200 &&
        response.data.emailInvites.length > 0 &&
        response.data.emailInvites.length <= 200,
    );
    older ??= response;
    for (const item of response.data.emailInvites) {
      assert('request appears on one page only', !seen.has(item.user_id));
      seen.add(item.user_id);
    }
    cursor = response.data.nextCursor;
    pages++;
    if (pages > 10) throw Error('Host inbox cursor did not end');
  }
  assert(
    'all request pages reach full history',
    pages >= 2 &&
      seen.size === (await db.prepare('SELECT COUNT(*) AS n FROM email_invites').first()).n,
  );
  assert(
    'older page hides consent and proof material',
    !JSON.stringify(older.data).includes('private-revision-') &&
      !JSON.stringify(older.data).includes('verify_hash'),
  );
  assert(
    'invalid cursor rejected',
    (await call(null, 'host', '/api/community?view=hostEmailRequests&cursor=bad')).status === 400,
  );
  assert(
    'member cannot page through host requests',
    (
      await call(
        null,
        'member',
        '/api/community?view=hostEmailRequests&cursor=' +
          encodeURIComponent(notebook.data.nextCursor),
      )
    ).status === 403,
  );
  const olderRequest = older.data.emailInvites.find((i) => i.user_id.startsWith('overflow-'));
  const olderDecision = await mf.dispatchFetch('https://momo.test/api/community', {
    method: 'POST',
    headers: {
      Origin: 'https://momo.test',
      'Content-Type': 'application/json',
      Cookie: cookieFor('host'),
    },
    body: JSON.stringify({
      action: 'emailRequestStatus',
      userId: olderRequest.user_id,
      status: 'reviewed',
      requestVersion: olderRequest.requestVersion,
    }),
  });
  assert('host can review an older request using its snapshot', olderDecision.status === 200);
  await db
    .prepare(
      'INSERT INTO email_deliveries(id,user_id,event_id,revision,status,created,updated) VALUES(?,?,?,?,?,?,?)',
    )
    .bind(
      'older-page-attempt',
      olderRequest.user_id,
      eventId,
      'test-revision',
      'unknown',
      overflowAt,
      overflowAt,
    )
    .run();
  const refreshedOlder = await call(
    null,
    'host',
    '/api/community?view=hostEmailRequests&cursor=' + encodeURIComponent(notebook.data.nextCursor),
  );
  assert(
    'older page refresh includes status and its attempt',
    refreshedOlder.data.emailInvites.find((i) => i.user_id === olderRequest.user_id)?.status ===
      'reviewed' &&
      refreshedOlder.data.emailDeliveries.some(
        (d) =>
          d.user_id === olderRequest.user_id && d.event_id === eventId && d.status === 'unknown',
      ),
  );
  const searchPath =
    '/api/community?view=hostEmailRequests&scope=interest&filter=reviewed&search=' +
    encodeURIComponent(olderRequest.email);
  const found = await call(null, 'host', searchPath);
  assert(
    'full-history search finds a request beyond the newest page',
    found.status === 200 &&
      found.data.total === 1 &&
      found.data.emailInvites[0]?.user_id === olderRequest.user_id &&
      found.data.nextCursor === null,
  );
  assert(
    'stage counts cover all matching requests',
    found.data.stageCounts.all === 1 &&
      found.data.stageCounts.reviewed === 1 &&
      found.data.stageCounts.requested === 0,
  );
  const scoped = await call(null, 'host', searchPath + '&eventId=' + encodeURIComponent(eventId));
  assert('interest search remains separate from a selected event', scoped.data.total === 1);
  const noPlanMatch = await call(
    null,
    'host',
    '/api/community?view=hostEmailRequests&scope=selected&eventId=' +
      encodeURIComponent(eventId) +
      '&search=' +
      encodeURIComponent(olderRequest.email),
  );
  assert(
    'selected plan search excludes general interest',
    noPlanMatch.data.total === 0 && noPlanMatch.data.emailInvites.length === 0,
  );
  const attemptSearch = await call(
    null,
    'host',
    '/api/community?view=hostEmailRequests&scope=interest&filter=attention&eventId=' +
      encodeURIComponent(eventId) +
      '&search=' +
      encodeURIComponent(olderRequest.email),
  );
  assert(
    'full-history attempt filter uses the selected plan',
    attemptSearch.data.total === 1 &&
      attemptSearch.data.emailInvites[0]?.user_id === olderRequest.user_id &&
      attemptSearch.data.stageCounts.attention === 1,
  );
  await db
    .prepare(
      'INSERT INTO email_deliveries(id,user_id,event_id,revision,status,created,updated) VALUES(?,?,?,?,?,?,?)',
    )
    .bind(
      'newer-page-attempt',
      olderRequest.user_id,
      eventId,
      'test-revision',
      'accepted',
      overflowAt + 1,
      overflowAt + 1,
    )
    .run();
  const resolvedAttempt = await call(
    null,
    'host',
    '/api/community?view=hostEmailRequests&scope=interest&filter=attention&eventId=' +
      encodeURIComponent(eventId) +
      '&search=' +
      encodeURIComponent(olderRequest.email),
  );
  assert(
    'a newer accepted attempt removes the older request from attention',
    resolvedAttempt.data.total === 0 &&
      resolvedAttempt.data.stageCounts.attention === 0 &&
      resolvedAttempt.data.emailInvites.length === 0,
  );
  assert(
    'invalid host filter rejected',
    (await call(null, 'host', '/api/community?view=hostEmailRequests&filter=unexpected')).status ===
      400,
  );
  assert(
    'member cannot search host request history',
    (await call(null, 'member', searchPath)).status === 403,
  );
} finally {
  await mf.dispose();
}

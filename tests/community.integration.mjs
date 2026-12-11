import { fileURLToPath } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, realpathSync, readdirSync } from 'node:fs';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const require = createRequire(realpathSync(root + '/node_modules/wrangler/package.json'));
const { Miniflare } = require('miniflare');
const hostPasscode = 'disposable-host-passcode-123';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const tokenFor = (user) => hash('seat:' + user);
const userIdFor = (user) => 'm_' + hash('member:' + tokenFor(user)).slice(0, 32);
const cookieFor = (user) =>
  user
    ? `momo_sid=${tokenFor(user)}` +
      (user === 'host' ? `; momo_host=${hash('host:' + hostPasscode + ':' + tokenFor(user))}` : '')
    : '';
const memberDbId = userIdFor('member'),
  otherDbId = userIdFor('other'),
  thirdDbId = userIdFor('third');
const translateIds = (data) =>
  data && typeof data === 'object'
    ? Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          ['userId', 'peerId'].includes(key) && typeof value === 'string'
            ? userIdFor(value)
            : value,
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
  r2Buckets: ['BUCKET'],
  bindings: {
    HOST_PASSCODE: hostPasscode,
    ADMIN_USERNAME: 'momo',
    WHATSAPP_APP_SECRET: 'local-test-secret',
    WHATSAPP_PHONE_NUMBER_ID: '123456789',
    WHATSAPP_VERIFY_TOKEN: 'local-verify',
  },
});
try {
  const db = await mf.getD1Database('DB');
  for (const file of readdirSync(root + '/drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    for (const s of readFileSync(root + '/drizzle/' + file, 'utf8').split(
      '--> statement-breakpoint',
    ))
      if (s.trim()) await db.prepare(s).run();
  async function call(path = '/api/community', data, user = 'member') {
    const headers = { 'Content-Type': 'application/json', Origin: 'https://momo.test' };
    if (user) headers.Cookie = cookieFor(user);
    const r = await mf.dispatchFetch('https://momo.test' + path, {
      headers,
      method: data ? 'POST' : 'GET',
      body: data ? JSON.stringify(translateIds(data)) : undefined,
    });
    const d = await r.json();
    return { status: r.status, data: d };
  }
  function assert(name, r, status) {
    if (r.status !== status) throw Error(name + ': ' + JSON.stringify(r));
    console.log('PASS ' + name + ' (' + status + ')');
  }
  assert('public event data', await call('/api/community', null, null), 200);
  assert(
    'anonymous mutation denied',
    await call('/api/community', { action: 'profile' }, null),
    401,
  );
  assert('anonymous chat ticket denied', await call('/api/chat', { room: 'weekend' }, null), 401);
  const chatSetup = await call('/api/chat', { room: 'weekend' });
  assert('real-time chat stays disabled without setup', chatSetup, 200);
  if (chatSetup.data.enabled !== false) throw Error('Unexpected real-time chat activation');
  assert('member host access denied', await call('/api/community?view=host'), 403);
  assert('host access granted', await call('/api/community?view=host', null, 'host'), 200);
  assert(
    'profile details and rules required',
    await call('/api/community', { action: 'profile', nickname: 'Test', avatar: 0 }),
    400,
  );
  assert(
    'profile saved without an age eligibility gate',
    await call('/api/community', {
      action: 'profile',
      nickname: 'Chutney',
      age: 16,
      gender: 'Woman',
      avatar: 2,
      rules: true,
    }),
    200,
  );
  const photoBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
    'base64',
  );
  async function uploadPhoto(kind, user = 'member', consent = true) {
    const form = new FormData();
    form.set('photo', new Blob([photoBytes], { type: 'image/png' }), 'test.png');
    form.set('kind', kind);
    form.set('caption', 'Disposable local photo');
    form.set('category', 'Food');
    if (consent) form.set('consent', 'yes');
    const headers = { Origin: 'https://momo.test' };
    if (user) headers.Cookie = cookieFor(user);
    const request = new Request('https://momo.test/api/upload', {
      method: 'POST',
      headers,
      body: form,
    });
    const r = await mf.dispatchFetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: await request.arrayBuffer(),
    });
    return { status: r.status, data: await r.json() };
  }
  assert('anonymous upload denied', await uploadPhoto('profile', null), 401);
  assert('member gallery upload denied', await uploadPhoto('gallery'), 403);
  assert('photo consent required', await uploadPhoto('profile', 'member', false), 400);
  assert('photo upload paused without processing', await uploadPhoto('profile'), 503);
  assert('host photo upload paused without processing', await uploadPhoto('gallery', 'host'), 503);
  const photoBucket = await mf.getR2Bucket('BUCKET');
  const profilePhoto = { data: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } };
  await photoBucket.put(profilePhoto.data.id, photoBytes, {
    httpMetadata: { contentType: 'image/png' },
  });
  await db
    .prepare('UPDATE profiles SET photo=? WHERE id=?')
    .bind(profilePhoto.data.id, memberDbId)
    .run();
  assert(
    'member photo requires sign-in',
    await call('/api/media/' + profilePhoto.data.id, null, null),
    401,
  );
  const signedPhoto = await mf.dispatchFetch(
    'https://momo.test/api/media/' + profilePhoto.data.id,
    { headers: { Cookie: cookieFor('other') } },
  );
  if (
    signedPhoto.status !== 200 ||
    signedPhoto.headers.get('content-type') !== 'image/png' ||
    signedPhoto.headers.get('cache-control') !== 'private, no-store'
  )
    throw Error('Member photo access or cache policy failed');
  console.log('PASS member photo signed-in access and private cache policy');
  const galleryPhoto = { data: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } };
  await photoBucket.put(galleryPhoto.data.id, photoBytes, {
    httpMetadata: { contentType: 'image/png' },
  });
  await db
    .prepare('INSERT INTO gallery(id,caption,category,created) VALUES(?,?,?,?)')
    .bind(galleryPhoto.data.id, 'Disposable local photo', 'Food', Date.now())
    .run();
  if (
    (await mf.dispatchFetch('https://momo.test/api/media/' + galleryPhoto.data.id)).status !== 200
  )
    throw Error('Published gallery photo not visible');
  console.log('PASS published gallery photo public through media route');
  assert(
    'host removes gallery photo',
    await call('/api/community', { action: 'removePhoto', id: galleryPhoto.data.id }, 'host'),
    200,
  );
  if (await photoBucket.get(galleryPhoto.data.id)) throw Error('Removed gallery photo left in R2');
  console.log('PASS gallery deletion removes R2 object');
  assert(
    'invalid phone rejected',
    await call('/api/community', {
      action: 'invite',
      phone: 'bad',
      city: 'Test City',
      consent: true,
    }),
    400,
  );
  assert(
    'invite saved',
    await call('/api/community', {
      action: 'invite',
      phone: '+12025550123',
      city: 'Test City',
      consent: true,
      foodTheme: 'menu',
    }),
    200,
  );
  const me = await call('/api/community?view=me');
  if ('phone' in me.data.invite) throw Error('phone leaked');
  console.log('PASS profile response excludes phone');
  if (
    me.data.invite.foodTheme !== 'menu' ||
    !/^MM-[A-F0-9]{10}$/i.test(me.data.invite.reference) ||
    me.data.invite.deliveryStatus !== 'Not sent'
  )
    throw Error('Missing invite receipt');
  console.log('PASS themed request receipt');
  assert(
    'message saved',
    await call('/api/community', { action: 'message', room: 'weekend', body: 'Test hello' }),
    200,
  );
  assert(
    'rate limit',
    await call('/api/community', { action: 'message', room: 'weekend', body: 'too fast' }),
    429,
  );
  const chat = await call('/api/community?view=chat&room=weekend');
  const m = chat.data.messages[0];
  if (
    m.user_id ||
    m.phone ||
    m.email ||
    m.nickname !== 'Chutney' ||
    m.age !== 16 ||
    m.gender !== 'Woman'
  )
    throw Error('Chat profile/privacy failure');
  console.log('PASS chat shows nickname, age and gender without identity or contact details');
  assert(
    'report saved',
    await call(
      '/api/community',
      { action: 'report', messageId: m.id, reason: 'Test moderation' },
      'other',
    ),
    200,
  );
  assert(
    'duplicate report is idempotent',
    await call(
      '/api/community',
      { action: 'report', messageId: m.id, reason: 'Second attempt' },
      'other',
    ),
    200,
  );
  if (
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM reports WHERE message_id=? AND user_id=?')
        .bind(m.id, otherDbId)
        .first()
    ).n !== 1
  )
    throw Error('Duplicate report created a second row');
  console.log('PASS duplicate message reports are deduplicated per member');
  // The host "Dismiss report" action: report ids are ~74 chars, so this regresses
  // if the id length cap is too small (it was 60, which rejected every dismissal).
  const openReport = (await call('/api/community?view=host', null, 'host')).data.reports.find(
    (r) => r.message_id === m.id,
  );
  if (!openReport) throw Error('Host cannot see the message report to dismiss');
  assert(
    'host dismisses a message report',
    await call('/api/community', { action: 'resolveReport', id: openReport.id }, 'host'),
    200,
  );
  if (
    (await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE id=?').bind(openReport.id).first())
      .n !== 0
  )
    throw Error('Dismissed report was not deleted');
  console.log('PASS host can dismiss a message report');
  assert(
    'block saved',
    await call('/api/community', { action: 'block', messageId: m.id }, 'other'),
    200,
  );
  const blocked = await call('/api/community?view=chat&room=weekend', null, 'other');
  if (blocked.data.messages.length) throw Error('Block failed');
  console.log('PASS blocked messages hidden');
  assert('member cannot publish', await call('/api/community', { action: 'event' }), 403);
  assert(
    'host can publish',
    await call(
      '/api/community',
      {
        action: 'event',
        title: 'Test meetup',
        date: new Date(Date.now() + 7 * 86400000).toISOString(),
        venue: 'Test venue',
        cost: 'Pay at venue',
        description: 'Local testing only',
        category: 'Food',
      },
      'host',
    ),
    200,
  );
  const home = await call('/api/community', null, null);
  const eventId = home.data.events[0].id;
  const guidedStart = new Date(Date.now() + 2 * 86400000).toISOString(),
    guidedEnd = new Date(Date.now() + 2 * 86400000 + 2 * 3600000).toISOString();
  const guidedInput = {
    action: 'event',
    title: 'Local guided plan',
    date: guidedStart,
    venue: 'Disposable public venue, Test City',
    cost: 'Own order',
    category: 'Food',
    description: 'This raw field must not replace guided details',
    planDetails: {
      hostName: 'Local Host',
      endDate: guidedEnd,
      capacity: 8,
      meetingPoint: 'Public entrance',
      contact: 'host@example.test',
      access: 'Ask the venue about access',
      emergencyPlan: 'Ask venue staff for help and use the marked exit.',
      notes: 'Read and chat over a local test chai.',
      publicDetailsConfirmed: true,
    },
  };
  assert('member cannot publish a guided plan', await call('/api/community', guidedInput), 403);
  const eventCountBefore = await db.prepare('SELECT COUNT(*) AS n FROM events').first();
  assert(
    'guided publishing needs public-detail confirmation',
    await call(
      '/api/community',
      {
        ...guidedInput,
        preview: true,
        planDetails: { ...guidedInput.planDetails, publicDetailsConfirmed: false },
      },
      'host',
    ),
    400,
  );
  assert(
    'guided publishing rejects finish before start',
    await call(
      '/api/community',
      { ...guidedInput, planDetails: { ...guidedInput.planDetails, endDate: guidedStart } },
      'host',
    ),
    400,
  );
  if ((await db.prepare('SELECT COUNT(*) AS n FROM events').first()).n !== eventCountBefore.n)
    throw Error('Invalid guided plan created an event');
  const guidedPublished = await call('/api/community', guidedInput, 'host');
  assert('host publishes a guided plan', guidedPublished, 200);
  const publishedDetails = (
    await call('/api/community?view=plan&id=' + guidedPublished.data.id, null, null)
  ).data.event;
  if (
    !publishedDetails.description.includes('Host: Local Host') ||
    !publishedDetails.description.includes('Planned group: 8 people.') ||
    !publishedDetails.description.includes(guidedInput.planDetails.emergencyPlan) ||
    publishedDetails.description.includes(guidedInput.description) ||
    'planDetails' in publishedDetails
  )
    throw Error('Guided plan did not retain its public readable details');
  console.log('PASS guided details appear in the existing public plan without schema changes');
  assert(
    'remove disposable guided plan',
    await call('/api/community', { action: 'removeEvent', id: guidedPublished.data.id }, 'host'),
    200,
  );
  const seatsBeforeCalendar = await db.prepare('SELECT COUNT(*) AS n FROM member_controls').first();
  const calendar = await mf.dispatchFetch(
    'https://momo.test/api/plans/' + eventId + '/calendar?verify=private-token',
  );
  if (
    calendar.status !== 200 ||
    !calendar.headers.get('content-type')?.startsWith('text/calendar') ||
    calendar.headers.get('content-disposition') !==
      'attachment; filename="momo-plan-reminder.ics"' ||
    calendar.headers.get('cache-control') !== 'no-store' ||
    calendar.headers.has('set-cookie')
  )
    throw Error('Public calendar response contract');
  const calendarText = (await calendar.text()).replace(/\r\n /g, '');
  if (
    !calendarText.includes('STATUS:TENTATIVE') ||
    !calendarText.includes('URL:https://momo.test/join?event=' + eventId) ||
    calendarText.includes('private-token') ||
    (await db.prepare('SELECT COUNT(*) AS n FROM member_controls').first()).n !==
      seatsBeforeCalendar.n
  )
    throw Error('Calendar privacy or seat side effect');
  console.log(
    'PASS public calendar reminder downloads without creating a seat or forwarding URL tokens',
  );
  const missingCalendar = await mf.dispatchFetch(
    'https://momo.test/api/plans/00000000-0000-4000-8000-000000000000/calendar',
  );
  if (missingCalendar.status !== 404) throw Error('Missing calendar should return 404');
  const fixtureNow = Date.now(),
    discoveryIds = Array.from(
      { length: 70 },
      (_, i) => 'a1000000-0000-4000-8000-' + String(i).padStart(12, '0'),
    );
  await db.batch(
    discoveryIds.map((id, i) => {
      const instant = fixtureNow + (i < 35 ? -(i + 1) * 86400000 : (i - 34) * 86400000);
      const date =
        i === 35
          ? new Date(instant + 14 * 3600000).toISOString().slice(0, -1) + '+14:00'
          : i === 36
            ? new Date(instant - 12 * 3600000).toISOString().slice(0, -1) + '-12:00'
            : new Date(instant).toISOString();
      return db
        .prepare(
          "INSERT INTO events(id,title,date,venue,cost,description,category,created) VALUES(?,'Discovery local fixture',?,'Local public venue','Own order','Local fixture only','Food',?)",
        )
        .bind(id, date, fixtureNow);
    }),
  );
  const discovery = (await call('/api/community', null, null)).data.events;
  const futureDiscovery = discovery.filter((e) => Date.parse(e.date) > fixtureNow),
    pastDiscovery = discovery.filter((e) => Date.parse(e.date) <= fixtureNow);
  if (
    futureDiscovery.length !== 30 ||
    pastDiscovery.length !== 30 ||
    discovery[0].id !== discoveryIds[35] ||
    futureDiscovery.some(
      (e, i) => i && Date.parse(e.date) < Date.parse(futureDiscovery[i - 1].date),
    ) ||
    pastDiscovery.some((e, i) => i && Date.parse(e.date) > Date.parse(pastDiscovery[i - 1].date))
  )
    throw Error('Published plans were lost or ordered by date text instead of time');
  console.log('PASS past events cannot crowd future plans out of the bounded feed');
  const hiddenId = discoveryIds.at(-1);
  if (discovery.some((e) => e.id === hiddenId))
    throw Error('Expected a plan outside the public feed');
  const sharedPlan = await call('/api/community?view=plan&id=' + hiddenId, null, null);
  assert('shared plan resolves outside the public feed', sharedPlan, 200);
  if (
    sharedPlan.data.event.id !== hiddenId ||
    Object.keys(sharedPlan.data.event).sort().join(',') !== 'cost,date,description,id,title,venue'
  )
    throw Error('Shared plan exposed fields outside its public details');
  assert(
    'old shared plan remains readable',
    await call('/api/community?view=plan&id=' + discoveryIds[34], null, null),
    200,
  );
  const pastCalendar = await mf.dispatchFetch(
    'https://momo.test/api/plans/' + discoveryIds[0] + '/calendar',
  );
  if (pastCalendar.status !== 409) throw Error('Started plan calendar should be closed');
  console.log('PASS started plans cannot create new calendar reminders');
  assert(
    'missing public plan returns 404',
    await call('/api/community?view=plan&id=does-not-exist', null, null),
    404,
  );
  assert(
    'oversized plan id is refused',
    await call('/api/community?view=plan&id=' + 'a'.repeat(61), null, null),
    404,
  );
  const beforeStalePhone = (await call('/api/community?view=me')).data.invite;
  assert(
    'expired plan cannot replace a phone request',
    await call('/api/community', {
      action: 'invite',
      phone: '+12025550124',
      city: 'Changed city',
      consent: true,
      eventId: discoveryIds[0],
    }),
    400,
  );
  assert(
    'missing plan cannot replace a phone request',
    await call('/api/community', {
      action: 'invite',
      phone: '+12025550124',
      city: 'Changed city',
      consent: true,
      eventId: 'missing-plan',
    }),
    400,
  );
  if (
    JSON.stringify((await call('/api/community?view=me')).data.invite) !==
    JSON.stringify(beforeStalePhone)
  )
    throw Error('Rejected phone plan replaced the saved request');
  console.log('PASS stale phone requests preserve the original receipt');
  await db.batch(discoveryIds.map((id) => db.prepare('DELETE FROM events WHERE id=?').bind(id)));
  assert(
    'WhatsApp fails closed without setup',
    await call('/api/community', { action: 'sendWhatsApp', userId: 'member', eventId }, 'host'),
    400,
  );
  assert(
    'host can review request',
    await call(
      '/api/community',
      { action: 'requestStatus', userId: 'member', status: 'reviewed' },
      'host',
    ),
    200,
  );
  assert(
    'member cannot review requests',
    await call('/api/community', { action: 'requestStatus', userId: 'member', status: 'reviewed' }),
    403,
  );
  const host = await call('/api/community?view=host', null, 'host');
  if (
    host.data.whatsapp.configured ||
    !host.data.whatsapp.missing.includes('WHATSAPP_ACCESS_TOKEN')
  )
    throw Error('Setup guard failed');
  console.log('PASS WhatsApp missing setup disclosed without secrets');
  if (host.data.email.configured || !host.data.email.missing.includes('GMAIL_REFRESH_TOKEN'))
    throw Error('Email setup guard failed');
  console.log('PASS Gmail fails closed without sender authorization');
  assert(
    'email request saves without sender',
    await call('/api/community', {
      action: 'emailInvite',
      email: 'member@example.test',
      city: 'Test City',
      consent: true,
    }),
    200,
  );
  await db
    .prepare('UPDATE email_invites SET verified_at=? WHERE user_id=?')
    .bind(Date.now(), memberDbId)
    .run();
  const contactCheckedChat = await call('/api/community?view=chat&room=weekend');
  if (
    !contactCheckedChat.data.messages[0]?.contactChecked ||
    contactCheckedChat.data.messages[0]?.attended
  )
    throw Error('Chat trust marks did not distinguish confirmed contact from attendance');
  console.log('PASS chat exposes evidence-based contact and attendance marks');
  assert(
    'email verification waits for sender',
    await call('/api/community', { action: 'verifyEmail' }),
    400,
  );
  await db
    .prepare(
      "INSERT INTO deliveries(id,user_id,event_id,message_id,status,created,updated) VALUES('test',?,?,'wamid.test','accepted',1,1)",
    )
    .bind(memberDbId, eventId)
    .run();
  async function webhook(value, valid = true) {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            { field: 'messages', value: { metadata: { phone_number_id: '123456789' }, ...value } },
          ],
        },
      ],
    });
    const signature = createHmac('sha256', valid ? 'local-test-secret' : 'wrong')
      .update(body)
      .digest('hex');
    const r = await mf.dispatchFetch('https://momo.test/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature },
      body,
    });
    return { status: r.status, data: await r.json() };
  }
  assert(
    'forged WhatsApp callback denied',
    await webhook({ statuses: [{ id: 'wamid.test', status: 'delivered' }] }, false),
    403,
  );
  assert(
    'signed WhatsApp callback accepted',
    await webhook({ statuses: [{ id: 'wamid.test', status: 'read' }] }),
    200,
  );
  assert(
    'out-of-order status callback acknowledged',
    await webhook({ statuses: [{ id: 'wamid.test', status: 'sent' }] }),
    200,
  );
  if ((await db.prepare("SELECT status FROM deliveries WHERE id='test'").first()).status !== 'read')
    throw Error('Status downgraded');
  console.log('PASS delivery status does not downgrade');
  assert(
    'signed STOP processed',
    await webhook({ messages: [{ type: 'text', from: '12025550123', text: { body: 'STOP' } }] }),
    200,
  );
  if ((await call('/api/community?view=me')).data.invite !== null)
    throw Error('STOP did not remove request');
  console.log('PASS STOP removes request');
  assert(
    'wish needs a nickname',
    await call(
      '/api/community',
      { action: 'wish', title: 'Badminton', whenText: 'Sunday', area: 'Test', spots: 2 },
      'nobody',
    ),
    400,
  );
  await db.prepare('UPDATE profiles SET age=NULL WHERE id=?').bind(memberDbId).run();
  assert(
    'wish needs the complete social profile',
    await call('/api/community', {
      action: 'wish',
      title: 'Incomplete profile plan',
      whenText: 'Sunday',
      area: 'Test',
      spots: 2,
    }),
    400,
  );
  await db.prepare('UPDATE profiles SET age=16 WHERE id=?').bind(memberDbId).run();
  assert(
    'wish saved',
    await call('/api/community', {
      action: 'wish',
      title: 'Sunday badminton',
      whenText: 'Sunday 7am',
      area: 'Test City',
      spots: 2,
    }),
    200,
  );
  assert(
    'other member profile',
    await call(
      '/api/community',
      { action: 'profile', nickname: 'Gary', age: 28, gender: 'Man', avatar: 1, rules: true },
      'other',
    ),
    200,
  );
  const wishes = (await call('/api/community', null, 'other')).data.wishes;
  const wish = wishes[0];
  if (!wish || wish.by !== null || wish.joined !== 1 || 'user_id' in wish)
    throw Error('Wish board shape');
  console.log('PASS wish board keeps its creator anonymous');
  const anonWish = (await call('/api/community', null, null)).data.wishes[0];
  if (anonWish.by !== null || anonWish.gang.length) throw Error('Anonymous visitors saw nicknames');
  console.log('PASS anonymous wish view hides nicknames');
  assert(
    'member joins wish',
    await call('/api/community', { action: 'joinWish', id: wish.id }, 'other'),
    200,
  );
  if ((await call('/api/community', null, 'other')).data.wishes[0].status !== 'ready')
    throw Error('Gang not ready');
  console.log('PASS full gang marked ready');
  const duplicateNickname = await call(
    '/api/community',
    {
      action: 'profile',
      nickname: 'Chutney',
      age: 25,
      gender: 'Non-binary',
      avatar: 2,
      rules: true,
    },
    'third',
  );
  assert('duplicate nickname rejected', duplicateNickname, 409);
  if (
    !duplicateNickname.data.error.includes('Your name is still here') ||
    !duplicateNickname.data.error.includes('Try')
  )
    throw Error('Nickname alternatives missing');
  console.log('PASS duplicate nickname keeps the input and suggests alternatives');
  assert(
    'third member profile',
    await call(
      '/api/community',
      {
        action: 'profile',
        nickname: 'Pari',
        age: 25,
        gender: 'Non-binary',
        avatar: 2,
        rules: true,
      },
      'third',
    ),
    200,
  );
  assert(
    'full gang refuses more',
    await call('/api/community', { action: 'joinWish', id: wish.id }, 'third'),
    409,
  );
  assert(
    'gang member posts in gang room',
    await call(
      '/api/community',
      { action: 'message', room: 'w_' + wish.id, body: 'see you at the court' },
      'other',
    ),
    200,
  );
  assert(
    'outsider cannot read gang room',
    await call('/api/community?view=chat&room=w_' + wish.id, null, 'third'),
    403,
  );
  assert(
    'outsider cannot post in gang room',
    await call('/api/community', { action: 'message', room: 'w_' + wish.id, body: 'hi' }, 'third'),
    403,
  );
  const gm = (await call('/api/community?view=me', null, 'other')).data.gangs;
  if (!gm?.some((g) => g.room === 'w_' + wish.id)) throw Error('Gang room not listed');
  console.log('PASS gang room listed for members');
  assert('unknown room rejected', await call('/api/community?view=chat&room=nope'), 403);
  assert(
    'host plans the ready wish',
    await call(
      '/api/community',
      {
        action: 'event',
        wishId: wish.id,
        title: 'Badminton, planned',
        date: '2026-11-08T07:00:00+05:30',
        venue: 'Public court, Test City',
        cost: 'Court fee split',
        description: 'From a wish',
        category: 'Play',
      },
      'host',
    ),
    200,
  );
  const planned = (await call('/api/community', null, 'other')).data.wishes[0];
  if (planned.status !== 'planned' || !planned.eventId) throw Error('Wish not marked planned');
  console.log('PASS planned wish links to its event');
  assert(
    'plan for a missing wish rejected',
    await call(
      '/api/community',
      {
        action: 'event',
        wishId: 'nope',
        title: 'x plan',
        date: '2026-11-08T07:00:00+05:30',
        venue: 'Somewhere',
        cost: 'Free',
        description: 'Nothing',
        category: 'Play',
      },
      'host',
    ),
    400,
  );
  assert(
    'member reports a wish',
    await call(
      '/api/community',
      { action: 'reportWish', id: wish.id, reason: 'Not a public place' },
      'third',
    ),
    200,
  );
  const wr = (await call('/api/community?view=host', null, 'host')).data.reports.find(
    (r) => r.kind === 'wish',
  );
  if (!wr || !wr.body.startsWith('Wish: ')) throw Error('Wish report missing');
  console.log('PASS hosts see wish reports');
  assert(
    'non-owner cannot remove wish',
    await call('/api/community', { action: 'removeWish', id: wish.id }, 'other'),
    403,
  );
  assert(
    'host can remove wish',
    await call('/api/community', { action: 'removeWish', id: wish.id }, 'host'),
    200,
  );
  if (
    (await call('/api/community?view=host', null, 'host')).data.reports.some(
      (r) => r.kind === 'wish',
    )
  )
    throw Error('Wish report left behind');
  if (
    (await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE substr(room,1,2)='w_'").first()).n
  )
    throw Error('Gang room messages left behind');
  console.log('PASS removing a wish clears its reports');
  assert('ordinary member cannot open host controls', await call('/api/admin?view=members'), 403);
  assert('host dashboard loads', await call('/api/admin?view=overview', null, 'host'), 200);
  const directory = await call('/api/admin?view=members&q=Chutney', null, 'host');
  if (
    directory.status !== 200 ||
    directory.data.total !== 1 ||
    directory.data.members[0].nickname !== 'Chutney'
  )
    throw Error('Host directory search failed: ' + JSON.stringify(directory));
  console.log('PASS host member directory search');
  assert(
    'host adjusts nickname',
    await call(
      '/api/admin',
      { action: 'memberNickname', userId: 'third', nickname: 'Pari Changed' },
      'host',
    ),
    200,
  );
  assert(
    'new wish for attendance',
    await call('/api/community', {
      action: 'wish',
      title: 'Attendance picnic',
      whenText: 'Yesterday',
      area: 'Test City',
      spots: 3,
    }),
    200,
  );
  const attendanceWish = (await call('/api/community', null, 'member')).data.wishes.find(
    (w) => w.title === 'Attendance picnic',
  );
  assert(
    'second person joins attendance wish',
    await call('/api/community', { action: 'joinWish', id: attendanceWish.id }, 'other'),
    200,
  );
  assert(
    'host can set group size',
    await call('/api/admin', { action: 'gangSize', wishId: attendanceWish.id, spots: 2 }, 'host'),
    200,
  );
  assert(
    'capacity is enforced after host resize',
    await call('/api/community', { action: 'joinWish', id: attendanceWish.id }, 'third'),
    409,
  );
  const tapOne = await call(
    '/api/community',
    {
      action: 'wish',
      title: 'One tap table one',
      whenText: 'Next week',
      area: 'Test City',
      spots: 12,
    },
    'third',
  );
  assert('first one-tap test wish', tapOne, 200);
  const tapTwo = await call(
    '/api/community',
    {
      action: 'wish',
      title: 'One tap table two',
      whenText: 'Next week',
      area: 'Test City',
      spots: 12,
    },
    'other',
  );
  assert('second one-tap test wish', tapTwo, 200);
  const tapThree = await call(
    '/api/community',
    {
      action: 'wish',
      title: 'One tap table three',
      whenText: 'Next week',
      area: 'Test City',
      spots: 12,
    },
    'member',
  );
  assert('third one-tap test wish', tapThree, 200);
  const tapFour = await call(
    '/api/community',
    {
      action: 'wish',
      title: 'One tap table four',
      whenText: 'Next week',
      area: 'Test City',
      spots: 12,
    },
    'member',
  );
  assert('fourth one-tap test wish', tapFour, 200);
  assert(
    'one-click join works before profile',
    await call('/api/community', { action: 'joinWish', id: tapOne.data.id }, 'oneclick'),
    200,
  );
  assert(
    'unnamed seat joins second active group',
    await call('/api/community', { action: 'joinWish', id: tapTwo.data.id }, 'oneclick'),
    200,
  );
  assert(
    'unnamed seat joins third active group',
    await call('/api/community', { action: 'joinWish', id: tapThree.data.id }, 'oneclick'),
    200,
  );
  assert(
    'fourth active group is refused',
    await call('/api/community', { action: 'joinWish', id: tapFour.data.id }, 'oneclick'),
    429,
  );
  const raceJoins = await Promise.all(
    [tapOne, tapTwo, tapThree, tapFour].map((table) =>
      call('/api/community', { action: 'joinWish', id: table.data.id }, 'racejoin'),
    ),
  );
  if (
    raceJoins.filter((r) => r.status === 200).length !== 3 ||
    raceJoins.filter((r) => r.status === 429).length !== 1
  )
    throw Error('Concurrent joins bypassed the three-group budget');
  console.log('PASS concurrent joins cannot exceed three active groups');
  assert(
    'concurrent wish creator profile',
    await call(
      '/api/community',
      {
        action: 'profile',
        nickname: 'Local Planner',
        age: 25,
        gender: 'Test profile',
        avatar: 1,
        rules: true,
      },
      'racecreate',
    ),
    200,
  );
  const raceWishes = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      call(
        '/api/community',
        {
          action: 'wish',
          title: 'Parallel plan ' + i,
          whenText: 'Next week',
          area: 'Test City',
          spots: 4,
        },
        'racecreate',
      ),
    ),
  );
  if (
    raceWishes.filter((r) => r.status === 200).length !== 3 ||
    raceWishes.filter((r) => r.status === 429).length !== 1
  )
    throw Error('Concurrent creation bypassed the group budget');
  const incompleteOwnerJoin = await db
    .prepare(
      'SELECT w.id FROM wishes w WHERE w.user_id=? AND NOT EXISTS(SELECT 1 FROM wish_joins j WHERE j.wish_id=w.id AND j.user_id=w.user_id)',
    )
    .bind(userIdFor('racecreate'))
    .first();
  if (incompleteOwnerJoin) throw Error('Concurrent creation left a wish without its owner seat');
  console.log('PASS concurrent wish creation is limited and retains owner seats');
  assert(
    'mixed group creator profile',
    await call(
      '/api/community',
      {
        action: 'profile',
        nickname: 'Local Mixer',
        age: 25,
        gender: 'Test profile',
        avatar: 1,
        rules: true,
      },
      'racemixed',
    ),
    200,
  );
  const mixed = await Promise.all([
    call(
      '/api/community',
      {
        action: 'wish',
        title: 'Mixed plan one',
        whenText: 'Next week',
        area: 'Test City',
        spots: 4,
      },
      'racemixed',
    ),
    call(
      '/api/community',
      {
        action: 'wish',
        title: 'Mixed plan two',
        whenText: 'Next week',
        area: 'Test City',
        spots: 4,
      },
      'racemixed',
    ),
    call('/api/community', { action: 'joinWish', id: tapOne.data.id }, 'racemixed'),
    call('/api/community', { action: 'joinWish', id: tapTwo.data.id }, 'racemixed'),
  ]);
  if (
    mixed.filter((r) => r.status === 200).length !== 3 ||
    mixed.filter((r) => r.status === 429).length !== 1
  )
    throw Error('Mixed joins and creation bypassed the budget');
  console.log('PASS mixed concurrent joins and creation share one group budget');
  const ownGroups = (await call('/api/community?view=me', null, 'oneclick')).data.gangs;
  const ownGroup = ownGroups.find((g) => g.id === tapOne.data.id);
  if (
    ownGroups.length !== 3 ||
    !ownGroup ||
    ownGroup.mine ||
    ownGroup.whenText !== 'Next week' ||
    ownGroup.area !== 'Test City' ||
    ownGroup.spots !== 12 ||
    !Number.isInteger(ownGroup.joined) ||
    ownGroup.room !== 'w_' + tapOne.data.id ||
    'user_id' in ownGroup
  )
    throw Error('Personal group summary shape/privacy failure');
  console.log(
    'PASS personal gang summaries include counts and logistics without member identities',
  );
  const crowdedIds = Array.from(
    { length: 45 },
    (_, i) => 'f0000000-0000-4000-8000-' + String(i).padStart(12, '0'),
  );
  await db.batch(
    crowdedIds.map((id) =>
      db
        .prepare(
          "INSERT INTO wishes(id,user_id,title,when_text,area,spots,status,created) VALUES(?,'local-crowd-fixture','Newer public idea','Next week','Test City',4,'open',?)",
        )
        .bind(id, Date.now() + 1000),
    ),
  );
  const crowdedWall = (await call('/api/community', null, 'oneclick')).data.wishes;
  if (
    crowdedWall.some((w) => w.id === tapOne.data.id) ||
    (await call('/api/community?view=me', null, 'oneclick')).data.gangs.length !== 3
  )
    throw Error('Older personal gangs were lost behind the public wall limit');
  console.log('PASS personal gangs remain available beyond the public 40-wish window');
  await db.batch(crowdedIds.map((id) => db.prepare('DELETE FROM wishes WHERE id=?').bind(id)));
  const unnamedDirectory = await call(
    '/api/admin?view=members&q=' + encodeURIComponent(userIdFor('oneclick')),
    null,
    'host',
  );
  if (
    unnamedDirectory.status !== 200 ||
    unnamedDirectory.data.total !== 1 ||
    unnamedDirectory.data.members[0].nickname !== null
  )
    throw Error('Unnamed pilot seat missing from host controls');
  console.log('PASS host can find an unnamed one-click seat');
  assert(
    'host moves unnamed seat to queue',
    await call(
      '/api/admin',
      {
        action: 'memberStatus',
        userId: 'oneclick',
        status: 'queued',
        reason: 'Waiting for the next table.',
      },
      'host',
    ),
    200,
  );
  assert(
    'host messages unnamed seat',
    await call(
      '/api/admin',
      { action: 'hostMessage', userId: 'oneclick', body: 'You are on the next table list.' },
      'host',
    ),
    200,
  );
  const notice = await call('/api/community?view=notices', null, 'oneclick');
  if (
    notice.status !== 200 ||
    notice.data.status !== 'queued' ||
    notice.data.messages[0]?.body !== 'You are on the next table list.'
  )
    throw Error('Private pilot notice missing');
  console.log('PASS queued seat receives its private host note');
  assert(
    'queued member can release their own gang seat',
    await call('/api/community', { action: 'leaveWish', id: tapOne.data.id }, 'oneclick'),
    200,
  );
  const queuedGroups = (await call('/api/community?view=me', null, 'oneclick')).data.gangs;
  if (queuedGroups.length !== 2 || queuedGroups.some((g) => g.id === tapOne.data.id))
    throw Error('Released group seat still listed');
  assert(
    'leaving closes gang access',
    await call('/api/community?view=chat&room=w_' + tapOne.data.id, null, 'oneclick'),
    403,
  );
  assert(
    'queued member still cannot join another group',
    await call('/api/community', { action: 'joinWish', id: tapFour.data.id }, 'oneclick'),
    403,
  );
  assert(
    'host restores former queued member',
    await call(
      '/api/admin',
      {
        action: 'memberStatus',
        userId: 'oneclick',
        status: 'active',
        reason: 'Local regression only',
      },
      'host',
    ),
    200,
  );
  assert(
    'released seat makes room for another group',
    await call('/api/community', { action: 'joinWish', id: tapFour.data.id }, 'oneclick'),
    200,
  );
  assert(
    'host pauses a wish creator',
    await call(
      '/api/admin',
      {
        action: 'memberStatus',
        userId: 'racecreate',
        status: 'queued',
        reason: 'Local regression only',
      },
      'host',
    ),
    200,
  );
  assert(
    'paused creator cannot remove another persons wish',
    await call('/api/community', { action: 'removeWish', id: tapOne.data.id }, 'racecreate'),
    403,
  );
  assert(
    'paused creator can remove their own wish',
    await call(
      '/api/community',
      { action: 'removeWish', id: raceWishes.find((r) => r.status === 200).data.id },
      'racecreate',
    ),
    200,
  );
  assert(
    'paused creator still cannot start a new wish',
    await call(
      '/api/community',
      {
        action: 'wish',
        title: 'Paused test plan',
        whenText: 'Next week',
        area: 'Test City',
        spots: 4,
      },
      'racecreate',
    ),
    403,
  );
  assert(
    'sidekick application saved',
    await call(
      '/api/community',
      {
        action: 'sidekickApply',
        email: 'helper@example.test',
        city: 'Test City',
        helpWith: 'Meetup ideas',
        about: 'I can help plan small public food meetups.',
      },
      'supporter',
    ),
    200,
  );
  const sidekicks = await call('/api/admin?view=sidekicks', null, 'host');
  if (sidekicks.status !== 200 || sidekicks.data.applications[0]?.email !== 'helper@example.test')
    throw Error('Sidekick application missing');
  console.log('PASS host sees sidekick application');
  assert(
    'host updates sidekick status',
    await call(
      '/api/admin',
      { action: 'sidekickStatus', userId: 'supporter', status: 'contacted' },
      'host',
    ),
    200,
  );
  const pastDate = new Date(Date.now() - 3600000).toISOString();
  assert(
    'host publishes past local test plan',
    await call(
      '/api/community',
      {
        action: 'event',
        wishId: attendanceWish.id,
        title: 'Disposable attendance test',
        date: pastDate,
        venue: 'Local test venue',
        cost: 'Nothing',
        description: 'Local integration only',
        category: 'Play',
      },
      'host',
    ),
    200,
  );
  const attendedEvent = (await call('/api/community', null, 'host')).data.events.find(
    (e) => e.title === 'Disposable attendance test',
  );
  const plannedGroup = (await call('/api/community?view=me')).data.gangs.find(
    (g) => g.id === attendanceWish.id,
  );
  if (!plannedGroup?.mine || plannedGroup.eventId !== attendedEvent.id)
    throw Error('Own group did not link its published plan');
  console.log('PASS own-gang summary links the published plan');
  assert(
    'private opt-in needs attendance',
    await call('/api/direct', { action: 'preference', enabled: true }, 'member'),
    403,
  );
  assert(
    'host cannot mark a stranger attended',
    await call(
      '/api/admin',
      { action: 'attendance', eventId: attendedEvent.id, userId: 'third', attended: true },
      'host',
    ),
    403,
  );
  assert(
    'host confirms first attendance',
    await call(
      '/api/admin',
      { action: 'attendance', eventId: attendedEvent.id, userId: 'member', attended: true },
      'host',
    ),
    200,
  );
  assert(
    'host confirms second attendance',
    await call(
      '/api/admin',
      { action: 'attendance', eventId: attendedEvent.id, userId: 'other', attended: true },
      'host',
    ),
    200,
  );
  const attendedChat = await call('/api/community?view=chat&room=weekend');
  if (!attendedChat.data.messages[0]?.attended)
    throw Error('Host-recorded attendance trust mark missing from chat');
  console.log('PASS chat marks a host-confirmed attendee');
  assert(
    'first person opts in',
    await call('/api/direct', { action: 'preference', enabled: true }, 'member'),
    200,
  );
  assert(
    'second person opts in',
    await call('/api/direct', { action: 'preference', enabled: true }, 'other'),
    200,
  );
  assert(
    'existing block prevents private notes',
    await call('/api/direct', { action: 'start', peerId: 'other' }, 'member'),
    403,
  );
  assert(
    'blocked person can unblock',
    await call('/api/direct', { action: 'unblockPeer', peerId: 'member' }, 'other'),
    200,
  );
  const started = await call('/api/direct', { action: 'start', peerId: 'other' }, 'member');
  assert('shared attendees open private notes', started, 200);
  const privateRoom = started.data.room;
  if (!/^d_[0-9a-f]{32}$/.test(privateRoom)) throw Error('Private room ID failed');
  assert(
    'outsider cannot read private notes',
    await call('/api/community?view=chat&room=' + privateRoom, null, 'third'),
    403,
  );
  assert(
    'host cannot browse private notes',
    await call('/api/admin?view=messages&room=' + privateRoom, null, 'host'),
    400,
  );
  await db
    .prepare('UPDATE profiles SET last_message=0 WHERE id IN (?,?)')
    .bind(memberDbId, otherDbId)
    .run();
  assert(
    'first private note saved',
    await call(
      '/api/community',
      { action: 'message', room: privateRoom, body: 'Good to meet you' },
      'member',
    ),
    200,
  );
  const privateNote = (await call('/api/community?view=chat&room=' + privateRoom, null, 'other'))
    .data.messages[0];
  if (privateNote.body !== 'Good to meet you' || privateNote.user_id)
    throw Error('Private note leaked identity');
  console.log('PASS private note shows only nickname');
  assert(
    'outsider cannot report a private note',
    await call(
      '/api/community',
      { action: 'report', messageId: privateNote.id, reason: 'Not my room' },
      'third',
    ),
    403,
  );
  assert(
    'attendee can report private note',
    await call(
      '/api/community',
      { action: 'report', messageId: privateNote.id, reason: 'Local test report' },
      'other',
    ),
    200,
  );
  assert('host can see reported note', await call('/api/community?view=host', null, 'host'), 200);
  assert(
    'blocking a peer closes private notes',
    await call('/api/direct', { action: 'blockPeer', peerId: 'other' }, 'member'),
    200,
  );
  assert(
    'private read blocked both ways',
    await call('/api/community?view=chat&room=' + privateRoom, null, 'other'),
    403,
  );
  assert(
    'remove peer block',
    await call('/api/direct', { action: 'unblockPeer', peerId: 'other' }, 'member'),
    200,
  );
  assert(
    'suspend member',
    await call(
      '/api/admin',
      {
        action: 'memberStatus',
        userId: 'other',
        status: 'suspended',
        reason: 'Local moderation test',
      },
      'host',
    ),
    200,
  );
  assert(
    'suspended member cannot post',
    await call('/api/community', { action: 'message', room: 'weekend', body: 'blocked' }, 'other'),
    403,
  );
  assert(
    'suspension closes direct thread for both',
    await call('/api/community?view=chat&room=' + privateRoom, null, 'member'),
    403,
  );
  assert(
    'restore member',
    await call('/api/admin', { action: 'memberStatus', userId: 'other', status: 'active' }, 'host'),
    200,
  );
  assert(
    'opt-out closes existing thread',
    await call('/api/direct', { action: 'preference', enabled: false }, 'other'),
    200,
  );
  assert(
    'private thread unavailable after opt-out',
    await call('/api/community?view=chat&room=' + privateRoom, null, 'member'),
    403,
  );
  assert(
    'cannot remove an attended plan',
    await call('/api/community', { action: 'removeEvent', id: attendedEvent.id }, 'host'),
    409,
  );
  assert(
    'cannot silently edit an attended plan',
    await call(
      '/api/admin',
      {
        action: 'eventUpdate',
        eventId: attendedEvent.id,
        title: 'Changed',
        date: pastDate,
        venue: 'Local test venue',
        cost: 'Nothing',
        description: 'Change',
        category: 'Play',
      },
      'host',
    ),
    409,
  );
  assert(
    'delete member requires exact nickname',
    await call(
      '/api/admin',
      { action: 'deleteMember', userId: 'third', confirmNickname: 'wrong' },
      'host',
    ),
    400,
  );
  assert(
    'host deletes member data',
    await call(
      '/api/admin',
      { action: 'deleteMember', userId: 'third', confirmNickname: 'Pari Changed' },
      'host',
    ),
    200,
  );
  if (await db.prepare('SELECT id FROM profiles WHERE id=?').bind(thirdDbId).first())
    throw Error('Host deletion left member profile');
  console.log('PASS host deletion removes member profile');
  assert('withdraw invite', await call('/api/community', { action: 'withdraw' }), 200);
  assert('delete own data', await call('/api/community', { action: 'deleteAccount' }), 200);
  const count = await db
    .prepare(
      'SELECT (SELECT COUNT(*) FROM profiles WHERE id=?)+(SELECT COUNT(*) FROM wishes WHERE user_id=?)+(SELECT COUNT(*) FROM wish_joins WHERE user_id=?) AS n',
    )
    .bind(memberDbId, memberDbId, memberDbId)
    .first();
  if (count.n) throw Error('Cleanup failed');
  console.log('PASS account data deleted');
  if (await photoBucket.get(profilePhoto.data.id)) throw Error('Account photo left in R2');
  console.log('PASS account deletion removes profile photo');
} finally {
  await mf.dispose();
}

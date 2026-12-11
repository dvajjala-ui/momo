import { guidedPlan } from '../../../lib/host-plan';
import { env } from 'cloudflare:workers';
import {
  emailConfig,
  saveEmailInvite,
  requestEmailVerification,
  previewEmailLetter,
  sendEmailInvitation,
  setEmailRequestStatus,
  EmailRequestChanged,
  maskEmail,
  emailAddress,
} from '../../../lib/email';
import { hostEmailPage } from '../../../lib/host-email-page';
import { whatsappConfig, sendInvitation } from '../../../lib/whatsapp';
import { invitationReadiness } from '../../../lib/invitation-readiness';
import {
  beginPhoneVerification,
  verificationSetup,
  PHONE_VERIFICATION_WINDOW,
} from '../../../lib/phone-verification';
import {
  db,
  identity,
  isAdmin,
  json,
  sameOrigin,
  str,
  bucket,
  readBounded,
  requestReference,
  uploadsEnabled,
} from '../../../lib/momo-server';
import { deleteMemberData } from '../../../lib/member-lifecycle';
import {
  memberIsActive,
  canUseDirectThread,
  ensureMemberAccess,
  COMMUNITY_CAPACITY,
} from '../../../lib/member-access';
import { chatConfig, chatRequest } from '../../../lib/realtime';
const ROOMS = ['weekend', 'food', 'games'];
const LETTERS = ['hero', 'princess', 'notebook'];
const WISH_DAYS = 45 * 86400000;
type User = NonNullable<Awaited<ReturnType<typeof identity>>>;
type WishRow = {
  id: string;
  user_id: string;
  title: string;
  when_text: string;
  area: string;
  spots: number;
  status: string;
  created: number;
  nickname: string | null;
  avatar: number | null;
  joined: number;
  event_id: string | null;
};
type WishJoinRow = { wish_id: string };
type WishAvatarRow = { wish_id: string; nickname: string | null; avatar: number | null };
type EmailInviteRow = {
  city: string;
  status: string;
  event_id: string | null;
  event_title: string | null;
  email: string;
  verified_at: number | null;
  letter_style: string;
  created: number;
  revision: string;
};
type InviteRow = {
  city: string;
  status: string;
  event_id: string | null;
  eventTitle: string | null;
  created: number;
  food_theme: string;
  letter_style: string | null;
  phone: string;
  phone_verified_at: number | null;
};
type DeliveryRow = { status: string };
type GangRow = {
  id: string;
  title: string;
  when_text: string;
  area: string;
  spots: number;
  joined: number;
  mine: number;
  event_id: string | null;
};
async function memberGangs(userId: string) {
  const rows = (
    await db()
      .prepare(
        `SELECT w.id,w.title,w.when_text,w.area,w.spots,(w.user_id=?) AS mine,
   (SELECT COUNT(*) FROM wish_joins members WHERE members.wish_id=w.id) AS joined,
   (SELECT e.id FROM events e WHERE e.wish_id=w.id ORDER BY e.created DESC,e.id DESC LIMIT 1) AS event_id
   FROM wish_joins j JOIN wishes w ON w.id=j.wish_id WHERE j.user_id=? AND w.created>? ORDER BY w.created DESC,w.id DESC LIMIT 12`,
      )
      .bind(userId, userId, Date.now() - WISH_DAYS)
      .all<GangRow>()
  ).results;
  return rows.map((g) => ({
    id: g.id,
    room: 'w_' + g.id,
    title: g.title,
    whenText: g.when_text,
    area: g.area,
    spots: Number(g.spots),
    joined: Number(g.joined),
    mine: !!g.mine,
    eventId: g.event_id,
  }));
}
// Gang rooms ("w_<wishId>") are open only to people in that wish's gang, plus hosts.
async function canUseRoom(room: string, user: User) {
  if (ROOMS.includes(room)) return true;
  if (/^d_[0-9a-f]{32}$/.test(room)) return canUseDirectThread(room.slice(2), user.userId);
  if (!/^w_[0-9a-f-]{36}$/.test(room)) return false;
  if (isAdmin(user))
    return !!(await db().prepare('SELECT id FROM wishes WHERE id=?').bind(room.slice(2)).first());
  return !!(await db()
    .prepare('SELECT id FROM wish_joins WHERE wish_id=? AND user_id=?')
    .bind(room.slice(2), user.userId)
    .first());
}
const authMode = () => 'device' as const;
const storage = () => String((env as unknown as Record<string, unknown>).MOMO_STORAGE || 'durable');
async function wishBoard(user: User | null) {
  const since = Date.now() - WISH_DAYS;
  const rows = (
    await db()
      .prepare(
        'SELECT w.id,w.user_id,w.title,w.when_text,w.area,w.spots,w.status,w.created,p.nickname,p.avatar,(SELECT COUNT(*) FROM wish_joins j WHERE j.wish_id=w.id) AS joined,(SELECT e.id FROM events e WHERE e.wish_id=w.id ORDER BY e.created DESC LIMIT 1) AS event_id FROM wishes w LEFT JOIN profiles p ON p.id=w.user_id WHERE w.created>? ORDER BY w.created DESC LIMIT 40',
      )
      .bind(since)
      .all<WishRow>()
  ).results;
  const gangs: Record<string, { nickname: string; avatar: number }[]> = {};
  const mine = new Set<string>();
  if (user && rows.length) {
    const ids = rows.map((w) => w.id),
      marks = ids.map(() => '?').join(',');
    const mineRows = (
      await db()
        .prepare(`SELECT wish_id FROM wish_joins WHERE user_id=? AND wish_id IN (${marks})`)
        .bind(user.userId, ...ids)
        .all<WishJoinRow>()
    ).results;
    for (const joined of mineRows) mine.add(joined.wish_id);
    // Only the eight avatars shown by the card are transferred, even for a large gang.
    const avatars = (
      await db()
        .prepare(
          `SELECT wish_id,nickname,avatar FROM (SELECT j.wish_id,p.nickname,p.avatar,ROW_NUMBER() OVER(PARTITION BY j.wish_id ORDER BY j.created,j.id) AS slot FROM wish_joins j LEFT JOIN profiles p ON p.id=j.user_id WHERE j.wish_id IN (${marks})) WHERE slot<=8`,
        )
        .bind(...ids)
        .all<WishAvatarRow>()
    ).results;
    for (const g of avatars)
      (gangs[g.wish_id] ??= []).push({
        nickname: g.nickname || 'someone',
        avatar: Number(g.avatar) || 0,
      });
  }
  // The wall never identifies the person who made a wish. Gang members meet in
  // the private room only after joining.
  return rows.map((w) => ({
    id: w.id,
    title: w.title,
    whenText: w.when_text,
    area: w.area,
    spots: Number(w.spots),
    status: w.event_id ? 'planned' : w.status,
    eventId: w.event_id || null,
    created: Number(w.created),
    joined: Number(w.joined),
    mine: !!user && w.user_id === user.userId,
    joinedByMe: mine.has(w.id),
    by: null,
    gang: user ? gangs[w.id] || [] : [],
  }));
}
export async function GET(req: Request) {
  try {
    const user = await identity(),
      admin = isAdmin(user),
      q = new URL(req.url).searchParams.get('view') || 'home';
    if (q === 'plan') {
      const id = new URL(req.url).searchParams.get('id');
      if (!id || id.length > 60) return json({ error: 'This plan is no longer available.' }, 404);
      const event = await db()
        .prepare('SELECT id,title,date,venue,cost,description FROM events WHERE id=?')
        .bind(id)
        .first();
      return event ? json({ event }) : json({ error: 'This plan is no longer available.' }, 404);
    }
    if (q === 'home') {
      const active = await db()
        .prepare("SELECT COUNT(*) AS n FROM member_controls WHERE status='active'")
        .first<{ n: number }>();
      const now = new Date().toISOString();
      return json({
        events: (
          await db()
            .prepare(
              `
 SELECT * FROM (SELECT * FROM events WHERE julianday(date)>julianday(?) ORDER BY julianday(date),id LIMIT 30)
 UNION ALL SELECT * FROM (SELECT * FROM events WHERE julianday(date)<=julianday(?) ORDER BY julianday(date) DESC,id LIMIT 30)
 `,
            )
            .bind(now, now)
            .all()
        ).results,
        gallery: (await db().prepare('SELECT * FROM gallery ORDER BY created DESC LIMIT 60').all())
          .results,
        wishes: await wishBoard(user),
        pilot: { active: Number(active?.n || 0), capacity: COMMUNITY_CAPACITY },
      });
    }
    if (!user)
      return json(
        {
          error: 'Pull up a chair to join the Momo community.',
          signedIn: false,
          auth: authMode(),
          storage: storage(),
        },
        401,
      );
    if (q === 'notices') {
      const status =
        (
          await db()
            .prepare('SELECT status FROM member_controls WHERE user_id=?')
            .bind(user.userId)
            .first<{ status: string }>()
        )?.status || 'active';
      const messages = (
        await db()
          .prepare(
            'SELECT id,body,created,read_at FROM host_messages WHERE user_id=? ORDER BY created DESC LIMIT 20',
          )
          .bind(user.userId)
          .all()
      ).results;
      return json({ status, messages, capacity: COMMUNITY_CAPACITY });
    }
    if (q === 'sidekick')
      return json({
        application:
          (await db()
            .prepare(
              'SELECT email,city,help_with,about,status,created,updated FROM sidekick_applications WHERE user_id=?',
            )
            .bind(user.userId)
            .first()) || null,
      });
    if (q === 'me') {
      const emailInvite = await db()
        .prepare(
          'SELECT i.*,e.title AS event_title FROM email_invites i LEFT JOIN events e ON e.id=i.event_id WHERE i.user_id=?',
        )
        .bind(user.userId)
        .first<EmailInviteRow>();
      const emailDelivery = emailInvite
        ? await db()
            .prepare(
              'SELECT status FROM email_deliveries WHERE user_id=? AND revision=? ORDER BY created DESC LIMIT 1',
            )
            .bind(user.userId, emailInvite.revision)
            .first<DeliveryRow>()
        : null;
      const invite = await db()
        .prepare(
          'SELECT i.*,e.title AS eventTitle,v.verified_at AS phone_verified_at FROM invites i LEFT JOIN events e ON i.event_id=e.id LEFT JOIN phone_verifications v ON v.user_id=i.user_id AND v.phone=i.phone AND v.verified_at>=? WHERE i.user_id=?',
        )
        .bind(Date.now() - PHONE_VERIFICATION_WINDOW, user.userId)
        .first<InviteRow>();
      const delivery = invite
        ? await db()
            .prepare('SELECT status FROM deliveries WHERE user_id=? ORDER BY created DESC LIMIT 1')
            .bind(user.userId)
            .first<DeliveryRow>()
        : null;
      return json({
        signedIn: true,
        admin,
        auth: authMode(),
        storage: storage(),
        photos: uploadsEnabled(),
        phoneVerificationAvailable: verificationSetup().available,
        emailConfigured: emailConfig().configured,
        emailInvite: emailInvite
          ? {
              city: emailInvite.city,
              status: emailInvite.status,
              eventId: emailInvite.event_id,
              eventTitle: emailInvite.event_title || undefined,
              maskedEmail: maskEmail(emailInvite.email),
              verified: !!emailInvite.verified_at,
              letterStyle: emailInvite.letter_style,
              reference: await requestReference(user.userId, emailInvite.created),
              deliveryStatus: emailDelivery?.status || 'Not sent',
            }
          : null,
        profile: await db()
          .prepare('SELECT nickname,avatar,photo,age,gender FROM profiles WHERE id=?')
          .bind(user.userId)
          .first(),
        gangs: await memberGangs(user.userId),
        invite: invite
          ? {
              city: invite.city,
              status: invite.status,
              event_id: invite.event_id,
              eventTitle: invite.eventTitle || undefined,
              created: invite.created,
              foodTheme: invite.food_theme,
              letterStyle: invite.letter_style || 'notebook',
              maskedPhone: '•••• ' + invite.phone.slice(-4),
              reference: await requestReference(user.userId, invite.created),
              deliveryStatus: delivery?.status || 'Not sent',
              phoneVerified: !!invite.phone_verified_at,
            }
          : null,
      });
    }
    if (q === 'chat') {
      const room = new URL(req.url).searchParams.get('room') || 'weekend';
      const realtime = chatConfig();
      if (realtime) {
        const result = await chatRequest(realtime, 'history', { room, userId: user.userId, admin });
        return json(result.result, result.status);
      }
      const gang = /^w_[0-9a-f-]{36}$/.test(room);
      const direct = /^d_[0-9a-f]{32}$/.test(room);
      if (!ROOMS.includes(room) && !gang && !direct)
        return json({ error: 'This room is not available.' }, 403);
      if (!isAdmin(user) && !(await memberIsActive(user.userId)))
        return json({ error: 'This seat is paused. Contact the host if this seems wrong.' }, 403);
      if (direct && !(await canUseDirectThread(room.slice(2), user.userId)))
        return json(
          { error: 'Private notes need shared attendance and both people opting in.' },
          403,
        );
      const access =
        'EXISTS (SELECT 1 FROM wishes w WHERE w.id=? AND (?=1 OR EXISTS (SELECT 1 FROM wish_joins j WHERE j.wish_id=w.id AND j.user_id=?)))';
      const query =
        'SELECT m.id,m.body,m.created,p.nickname,p.avatar,p.photo,p.age,p.gender,(m.user_id=?) AS mine,(EXISTS (SELECT 1 FROM email_invites ei WHERE ei.user_id=m.user_id AND ei.verified_at IS NOT NULL) OR EXISTS (SELECT 1 FROM phone_verifications pv WHERE pv.user_id=m.user_id AND pv.verified_at IS NOT NULL)) AS contactChecked,EXISTS (SELECT 1 FROM event_attendance ea WHERE ea.user_id=m.user_id) AS attended FROM messages m JOIN profiles p ON m.user_id=p.id WHERE m.room=? AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id=? AND b.blocked_id=m.user_id)' +
        (gang ? ' AND ' + access : '') +
        ' ORDER BY m.created DESC LIMIT 80';
      const messages = db()
        .prepare(query)
        .bind(
          user.userId,
          room,
          user.userId,
          ...(gang ? [room.slice(2), admin ? 1 : 0, user.userId] : []),
        );
      if (!gang) return json({ messages: (await messages.all()).results.reverse() });
      // One remote request per gang poll; the message query also enforces membership.
      const [allowed, rows] = await db().batch([
        db()
          .prepare('SELECT ' + access + ' AS allowed')
          .bind(room.slice(2), admin ? 1 : 0, user.userId),
        messages,
      ]);
      if (!(allowed.results?.[0] as { allowed?: number })?.allowed)
        return json({ error: 'This room is only for that gang.' }, 403);
      return json({ messages: (rows.results || []).reverse() });
    }
    if (q === 'hostEmailRequests') {
      if (!admin) return json({ error: 'Host access is restricted.', auth: authMode() }, 403);
      const params = new URL(req.url).searchParams;
      try {
        return json(
          await hostEmailPage({
            cursor: params.get('cursor'),
            scope: params.get('scope'),
            eventId: params.get('eventId'),
            filter: params.get('filter'),
            search: params.get('search'),
          }),
        );
      } catch (e) {
        if (
          e instanceof Error &&
          ['Invalid inbox page cursor.', 'Invalid inbox filter.'].includes(e.message)
        )
          return json({ error: e.message }, 400);
        throw e;
      }
    }
    if (q === 'host') {
      if (!admin) return json({ error: 'Host access is restricted.', auth: authMode() }, 403);
      const emailPage = await hostEmailPage();
      return json({
        email: emailConfig(),
        ...emailPage,
        emailInvitesTruncated: !!emailPage.nextCursor,
        whatsapp: whatsappConfig(),
        deliveries: (
          await db().prepare('SELECT * FROM deliveries ORDER BY created DESC LIMIT 200').all()
        ).results,
        invites: (
          await db()
            .prepare(
              'SELECT i.*,p.nickname,v.verified_at AS phone_verified_at FROM invites i LEFT JOIN profiles p ON i.user_id=p.id LEFT JOIN phone_verifications v ON v.user_id=i.user_id AND v.phone=i.phone AND v.verified_at>=? ORDER BY i.created DESC LIMIT 200',
            )
            .bind(Date.now() - PHONE_VERIFICATION_WINDOW)
            .all()
        ).results,
        reports: (
          await db()
            .prepare(
              "SELECT r.*,CASE WHEN r.kind='wish' THEN 'Wish: '||w.title ELSE m.body END AS body FROM reports r LEFT JOIN messages m ON r.kind='message' AND r.message_id=m.id LEFT JOIN wishes w ON r.kind='wish' AND r.message_id=w.id ORDER BY r.created DESC LIMIT 100",
            )
            .all()
        ).results,
      });
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    console.error('momo read failed', e);
    return json({ error: 'We could not load this right now. Please try again.' }, 503);
  }
}
export async function POST(req: Request) {
  try {
    if (!sameOrigin(req)) return json({ error: 'Please submit from this site.' }, 403);
    const user = await identity();
    if (!user) return json({ error: 'Pull up a chair first.' }, 401);
    if (Number(req.headers.get('content-length') || 0) > 10000)
      return json({ error: 'Request too large.' }, 413);
    const raw = new TextDecoder().decode(await readBounded(req, 10000));
    if (raw.length > 10000) return json({ error: 'Request too large.' }, 413);
    const b = JSON.parse(raw),
      now = Date.now(),
      id = crypto.randomUUID();
    // Member actions a queued/suspended seat may still take (leaving, reporting,
    // deleting, reading-state) — these never claim or require an active seat.
    const NO_SEAT_ACTIONS = [
      'deleteAccount',
      'withdraw',
      'withdrawEmail',
      'leaveWish',
      'removeWish',
      'report',
      'block',
      'profile',
      'sidekickApply',
      'markNotice',
    ];
    // Member actions that consume a pilot seat. A host-only or unknown action from
    // a non-host is denied here, BEFORE ensureMemberAccess, so a fresh device
    // cannot exhaust the 100 seats by POSTing a bogus or host action.
    const SEAT_ACTIONS = [
      'emailInvite',
      'verifyEmail',
      'verifyPhone',
      'invite',
      'message',
      'wish',
      'joinWish',
      'reportWish',
    ];
    if (!isAdmin(user)) {
      if (SEAT_ACTIONS.includes(b.action)) {
        const status = await ensureMemberAccess(user.userId);
        if (status !== 'active')
          return json(
            {
              error:
                status === 'queued'
                  ? 'The 100-seat pilot is full. Your seat is in the waiting queue and the host can message you here.'
                  : 'This seat is paused. Contact the host if this seems wrong.',
            },
            403,
          );
      } else if (!NO_SEAT_ACTIONS.includes(b.action)) {
        // Host-only or unknown action: deny without claiming a seat. Member
        // handlers below only run for the NO_SEAT actions that fall through here.
        return json({ error: 'Host access required.' }, 403);
      }
    }
    const profile = () =>
      db()
        .prepare(
          'SELECT nickname FROM profiles WHERE id=? AND age IS NOT NULL AND length(gender)>0',
        )
        .bind(user.userId)
        .first();
    if (b.action === 'profile') {
      if (b.rules !== true)
        return json({ error: 'Please accept the community rules and privacy notice.' }, 400);
      const nick = str(b.nickname, 2, 30),
        nicknameKey = nick.normalize('NFKC').toLocaleLowerCase('en'),
        age = Number(b.age),
        gender = str(b.gender, 1, 40);
      if (!Number.isInteger(age) || age < 1 || age > 120)
        return json({ error: 'Enter your age as a number from 1 to 120.' }, 400);
      if (!Number.isInteger(b.avatar) || b.avatar < 0 || b.avatar > 5)
        return json({ error: 'Choose a food avatar.' }, 400);
      await ensureMemberAccess(user.userId);
      const owner = await db()
        .prepare('SELECT user_id FROM nickname_claims WHERE nickname_key=?')
        .bind(nicknameKey)
        .first<{ user_id: string }>();
      if (owner && owner.user_id !== user.userId) {
        const suggestions = [nick + ' ✳', nick + ' + chai', 'hey ' + nick].map((x) =>
          x.slice(0, 30),
        );
        return json(
          {
            error: `That nickname is already at the table. Your name is still here. Try ${suggestions.join(', ')}.`,
          },
          409,
        );
      }
      if (!owner)
        await db()
          .prepare(
            'INSERT INTO nickname_claims(nickname_key,user_id) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET nickname_key=excluded.nickname_key',
          )
          .bind(nicknameKey, user.userId)
          .run();
      await db()
        .prepare(
          'INSERT INTO profiles(id,nickname,avatar,age,gender,created) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET nickname=excluded.nickname,avatar=excluded.avatar,age=excluded.age,gender=excluded.gender',
        )
        .bind(user.userId, nick, b.avatar, age, gender, now)
        .run();
      return json({ ok: true });
    }
    if (b.action === 'sidekickApply') {
      await ensureMemberAccess(user.userId);
      const email = emailAddress(b.email),
        city = str(b.city, 2, 60),
        helpWith = str(b.helpWith, 2, 120),
        about = str(b.about, 10, 800);
      await db()
        .prepare(
          "INSERT INTO sidekick_applications(user_id,email,city,help_with,about,status,created,updated) VALUES(?,?,?,?,?,'new',?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,city=excluded.city,help_with=excluded.help_with,about=excluded.about,status='new',updated=excluded.updated",
        )
        .bind(user.userId, email, city, helpWith, about, now, now)
        .run();
      return json({ ok: true });
    }
    if (b.action === 'emailInvite') return json(await saveEmailInvite(user.userId, b));
    if (b.action === 'verifyEmail') return json(await requestEmailVerification(user.userId));
    if (b.action === 'withdrawEmail') {
      await db().batch([
        db()
          .prepare(
            "UPDATE email_deliveries SET status='withdrawn',unsubscribe_hash=NULL,updated=? WHERE user_id=?",
          )
          .bind(now, user.userId),
        db().prepare('DELETE FROM email_invites WHERE user_id=?').bind(user.userId),
      ]);
      return json({ ok: true });
    }
    if (b.action === 'verifyPhone') return json(await beginPhoneVerification(user.userId));
    if (b.action === 'invite') {
      const phone = str(b.phone, 8, 20).replace(/[\s()-]/g, '');
      if (!/^\+[1-9]\d{7,14}$/.test(phone) || b.consent !== true)
        return json(
          { error: 'Use an international phone number (like +91…) and confirm consent.' },
          400,
        );
      const city = str(b.city, 2, 60);
      const letter = LETTERS.includes(b.letterStyle) ? b.letterStyle : 'notebook';
      if (b.eventId) {
        const event = await db()
          .prepare('SELECT date FROM events WHERE id=?')
          .bind(b.eventId)
          .first<{ date: string }>();
        if (!event || !Number.isFinite(Date.parse(event.date)) || Date.parse(event.date) <= now)
          return json({ error: 'This meetup is no longer accepting new requests.' }, 400);
      }
      await db().batch([
        db()
          .prepare(
            "INSERT INTO invites(user_id,phone,city,event_id,consent,status,created,food_theme,letter_style) VALUES(?,?,?,?,?,'requested',?,?,?) ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone,city=excluded.city,event_id=excluded.event_id,consent=excluded.consent,status='requested',created=invites.created,food_theme=excluded.food_theme,letter_style=excluded.letter_style",
          )
          .bind(
            user.userId,
            phone,
            city,
            b.eventId || null,
            'whatsapp-weekend-invites-v2:2026-10-05',
            now,
            b.foodTheme === 'menu' ? 'menu' : 'momo',
            letter,
          ),
        db()
          .prepare('DELETE FROM phone_verifications WHERE user_id=? AND phone<>?')
          .bind(user.userId, phone),
      ]);
      return json({ ok: true });
    }
    if (b.action === 'withdraw') {
      await db().batch([
        db()
          .prepare(
            "UPDATE email_deliveries SET status='withdrawn',unsubscribe_hash=NULL,updated=? WHERE user_id=?",
          )
          .bind(now, user.userId),
        db().prepare('DELETE FROM email_invites WHERE user_id=?').bind(user.userId),
        db()
          .prepare("UPDATE deliveries SET status='withdrawn',updated=? WHERE user_id=?")
          .bind(now, user.userId),
        db().prepare('DELETE FROM invites WHERE user_id=?').bind(user.userId),
        db().prepare('DELETE FROM phone_verifications WHERE user_id=?').bind(user.userId),
      ]);
      return json({ ok: true });
    }
    if (b.action === 'message') {
      const ready = await db()
        .prepare('SELECT id FROM profiles WHERE id=? AND age IS NOT NULL AND length(gender)>0')
        .bind(user.userId)
        .first();
      if (!ready) return json({ error: 'Create your chat profile before sending a message.' }, 400);
      const realtime = chatConfig();
      if (realtime) {
        const result = await chatRequest(realtime, 'send', {
          room: b.room,
          userId: user.userId,
          admin: isAdmin(user),
          body: b.body,
          clientId: b.clientId,
        });
        return json(result.result, result.status);
      }
      if (typeof b.room !== 'string' || !(await canUseRoom(b.room, user)))
        return json({ error: 'Choose a room you’re part of.' }, 403);
      const body = str(b.body, 1, 500);
      const throttle = await db()
        .prepare('UPDATE profiles SET last_message=? WHERE id=? AND last_message<?')
        .bind(now, user.userId, now - 3000)
        .run();
      if (!throttle.meta.changes)
        return json({ error: 'Please wait a few seconds before sending again.' }, 429);
      await db()
        .prepare('INSERT INTO messages(id,user_id,room,body,created) VALUES(?,?,?,?,?)')
        .bind(id, user.userId, b.room, body, now)
        .run();
      return json({ ok: true });
    }
    if (b.action === 'report' || b.action === 'block') {
      const message = await db()
        .prepare('SELECT user_id,room FROM messages WHERE id=?')
        .bind(str(b.messageId, 1, 60))
        .first<{ user_id: string; room: string }>();
      if (!message) return json({ error: 'Message not found.' }, 404);
      if (!(await canUseRoom(message.room, user)))
        return json({ error: 'This message is not in one of your rooms.' }, 403);
      if (b.action === 'report')
        await db()
          .prepare(
            'INSERT OR IGNORE INTO reports(id,user_id,message_id,reason,created) VALUES(?,?,?,?,?)',
          )
          .bind(
            'rm:' + user.userId + ':' + b.messageId,
            user.userId,
            b.messageId,
            str(b.reason, 3, 300),
            now,
          )
          .run();
      else
        await db()
          .prepare('INSERT OR IGNORE INTO blocks(id,user_id,blocked_id) VALUES(?,?,?)')
          .bind(user.userId + ':' + message.user_id, user.userId, message.user_id)
          .run();
      return json({ ok: true });
    }
    if (b.action === 'wish') {
      if (!(await profile()))
        return json({ error: 'Complete your social profile before starting a wish.' }, 400);
      const title = str(b.title, 3, 80),
        whenText = str(b.whenText, 2, 60),
        area = str(b.area, 2, 60),
        spots = Number(b.spots);
      if (!Number.isInteger(spots) || spots < 2 || spots > 12)
        return json({ error: 'A gang is 2 to 12 people.' }, 400);
      const active = await db()
        .prepare(
          'SELECT COUNT(*) AS n FROM wish_joins j JOIN wishes w ON w.id=j.wish_id WHERE j.user_id=? AND w.created>?',
        )
        .bind(user.userId, now - WISH_DAYS)
        .first<{ n: number }>();
      if (Number(active?.n) >= 3)
        return json(
          { error: 'You already have three active groups. Leave one before starting another.' },
          429,
        );
      const recent = await db()
        .prepare('SELECT COUNT(*) AS n FROM wishes WHERE user_id=? AND created>?')
        .bind(user.userId, now - 7 * 86400000)
        .first<{ n: number }>();
      if (Number(recent?.n) >= 3)
        return json({ error: 'Three wishes a week. Let these come true first.' }, 429);
      const created = await db().batch([
        db()
          .prepare(
            "INSERT INTO wishes(id,user_id,title,when_text,area,spots,status,created) SELECT ?,?,?,?,?,?,'open',? WHERE (SELECT COUNT(*) FROM wish_joins j JOIN wishes active ON active.id=j.wish_id WHERE j.user_id=? AND active.created>?)<3 AND (SELECT COUNT(*) FROM wishes recent WHERE recent.user_id=? AND recent.created>?)<3",
          )
          .bind(
            id,
            user.userId,
            title,
            whenText,
            area,
            spots,
            now,
            user.userId,
            now - WISH_DAYS,
            user.userId,
            now - 7 * 86400000,
          ),
        db()
          .prepare(
            'INSERT INTO wish_joins(id,wish_id,user_id,created) SELECT ?,id,?,? FROM wishes WHERE id=?',
          )
          .bind(id + ':' + user.userId, user.userId, now, id),
      ]);
      if (!created[0].meta.changes)
        return json(
          {
            error:
              'You have three active groups or have made three wishes this week. Let these plans come together first.',
          },
          429,
        );
      return json({ ok: true, id });
    }
    if (
      b.action === 'joinWish' ||
      b.action === 'leaveWish' ||
      b.action === 'removeWish' ||
      b.action === 'reportWish'
    ) {
      const wish = await db()
        .prepare('SELECT id,user_id,spots,created FROM wishes WHERE id=?')
        .bind(str(b.id, 1, 60))
        .first<{ id: string; user_id: string; spots: number; created: number }>();
      if (!wish || Number(wish.created) < now - WISH_DAYS)
        return json({ error: 'This wish is no longer on the wall.' }, 404);
      if (b.action === 'reportWish') {
        if (wish.user_id === user.userId)
          return json({ error: 'You can remove your own wish instead.' }, 400);
        await db()
          .prepare(
            "INSERT OR IGNORE INTO reports(id,user_id,message_id,kind,reason,created) VALUES(?,?,?,'wish',?,?)",
          )
          .bind(
            'rw:' + user.userId + ':' + wish.id,
            user.userId,
            wish.id,
            str(b.reason, 3, 300),
            now,
          )
          .run();
        return json({ ok: true });
      }
      if (b.action === 'removeWish') {
        if (wish.user_id !== user.userId && !isAdmin(user))
          return json({ error: 'Only the person who made this wish can remove it.' }, 403);
        await db().batch([
          db().prepare("DELETE FROM reports WHERE kind='wish' AND message_id=?").bind(wish.id),
          db()
            .prepare(
              "DELETE FROM reports WHERE kind='message' AND message_id IN (SELECT id FROM messages WHERE room=?)",
            )
            .bind('w_' + wish.id),
          db()
            .prepare('DELETE FROM messages WHERE room=?')
            .bind('w_' + wish.id),
          db().prepare('DELETE FROM wish_joins WHERE wish_id=?').bind(wish.id),
          db().prepare('UPDATE events SET wish_id=NULL WHERE wish_id=?').bind(wish.id),
          db().prepare('DELETE FROM wishes WHERE id=?').bind(wish.id),
        ]);
        return json({ ok: true });
      }
      if (wish.user_id === user.userId)
        return json({ error: 'You made this wish, so you’re already in the gang.' }, 400);
      if (b.action === 'leaveWish') {
        await db().batch([
          db()
            .prepare('DELETE FROM wish_joins WHERE wish_id=? AND user_id=?')
            .bind(wish.id, user.userId),
          db()
            .prepare(
              "UPDATE wishes SET status=CASE WHEN (SELECT COUNT(*) FROM wish_joins WHERE wish_id=?)>=spots THEN 'ready' ELSE 'open' END WHERE id=?",
            )
            .bind(wish.id, wish.id),
        ]);
        return json({ ok: true });
      }
      const already = await db()
        .prepare('SELECT id FROM wish_joins WHERE wish_id=? AND user_id=?')
        .bind(wish.id, user.userId)
        .first();
      if (!already) {
        const active = await db()
          .prepare(
            'SELECT COUNT(*) AS n FROM wish_joins j JOIN wishes w ON w.id=j.wish_id WHERE j.user_id=? AND w.created>?',
          )
          .bind(user.userId, now - WISH_DAYS)
          .first<{ n: number }>();
        if (Number(active?.n) >= 3)
          return json(
            { error: 'You already have three active groups. Leave one before joining another.' },
            429,
          );
      }
      // Check both group capacity and this seat's active-group budget in the insert itself.
      const joined = await db()
        .prepare(
          'INSERT OR IGNORE INTO wish_joins(id,wish_id,user_id,created) SELECT ?,candidate.id,?,? FROM wishes candidate WHERE candidate.id=? AND (SELECT COUNT(*) FROM wish_joins WHERE wish_id=candidate.id)<candidate.spots AND (SELECT COUNT(*) FROM wish_joins mine JOIN wishes active ON active.id=mine.wish_id WHERE mine.user_id=? AND active.created>?)<3',
        )
        .bind(wish.id + ':' + user.userId, user.userId, now, wish.id, user.userId, now - WISH_DAYS)
        .run();
      if (
        !joined.meta.changes &&
        !(await db()
          .prepare('SELECT id FROM wish_joins WHERE wish_id=? AND user_id=?')
          .bind(wish.id, user.userId)
          .first())
      ) {
        const active = await db()
          .prepare(
            'SELECT COUNT(*) AS n FROM wish_joins j JOIN wishes w ON w.id=j.wish_id WHERE j.user_id=? AND w.created>?',
          )
          .bind(user.userId, now - WISH_DAYS)
          .first<{ n: number }>();
        if (Number(active?.n) >= 3)
          return json(
            { error: 'You already have three active groups. Leave one before joining another.' },
            429,
          );
        return json({ error: 'This gang is full. Make a wish for the next one!' }, 409);
      }
      await db()
        .prepare(
          "UPDATE wishes SET status=CASE WHEN (SELECT COUNT(*) FROM wish_joins WHERE wish_id=?)>=spots THEN 'ready' ELSE 'open' END WHERE id=?",
        )
        .bind(wish.id, wish.id)
        .run();
      return json({ ok: true });
    }
    if (b.action === 'deleteAccount') {
      await deleteMemberData(user.userId, now);
      return json({ ok: true });
    }
    if (b.action === 'markNotice') {
      // Let a member clear host notes they have read. The live "queued" banner is
      // derived from member status, not a host_messages row, so it is unaffected.
      if (b.id === 'all')
        await db()
          .prepare('UPDATE host_messages SET read_at=? WHERE user_id=? AND read_at IS NULL')
          .bind(now, user.userId)
          .run();
      else
        await db()
          .prepare('UPDATE host_messages SET read_at=? WHERE user_id=? AND id=?')
          .bind(now, user.userId, str(b.id, 1, 60))
          .run();
      return json({ ok: true });
    }
    if (!isAdmin(user)) return json({ error: 'Host access required.' }, 403);
    if (b.action === 'previewEmail')
      return json(await previewEmailLetter(str(b.userId, 1, 150), str(b.eventId, 1, 60)));
    if (b.action === 'sendEmail')
      return json(
        await sendEmailInvitation(
          str(b.userId, 1, 150),
          str(b.eventId, 1, 60),
          b.requestVersion,
          b.letterVersion,
        ),
      );
    if (b.action === 'emailRequestStatus')
      return json(await setEmailRequestStatus(str(b.userId, 1, 150), b.status, b.requestVersion));
    if (b.action === 'previewInvitations')
      return json(await invitationReadiness(str(b.eventId, 1, 60)));
    if (b.action === 'sendWhatsApp')
      return json(await sendInvitation(str(b.userId, 1, 150), str(b.eventId, 1, 60)));
    if (b.action === 'requestStatus') {
      if (!['requested', 'reviewed', 'confirmed', 'declined'].includes(b.status))
        return json({ error: 'Unknown request status' }, 400);
      await db()
        .prepare('UPDATE invites SET status=? WHERE user_id=?')
        .bind(b.status, str(b.userId, 1, 150))
        .run();
      return json({ ok: true });
    }
    if (b.action === 'event') {
      const plan =
        b.planDetails !== undefined
          ? guidedPlan(b, now)
          : {
              title: str(b.title, 3, 100),
              date: str(b.date, 10, 35),
              venue: str(b.venue, 3, 150),
              cost: str(b.cost, 1, 100),
              description: str(b.description, 5, 1000),
              category: str(b.category, 2, 30),
              capacity: null,
              endDate: null,
            };
      if (!Number.isFinite(Date.parse(plan.date)))
        return json({ error: 'Choose a valid date.' }, 400);
      const wishId = typeof b.wishId === 'string' && b.wishId ? b.wishId : null;
      if (wishId && !(await db().prepare('SELECT id FROM wishes WHERE id=?').bind(wishId).first()))
        return json({ error: 'That wish is no longer on the wall.' }, 400);
      await db()
        .prepare(
          'INSERT INTO events(id,title,date,venue,cost,description,category,wish_id,capacity,end_date,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        )
        .bind(
          id,
          plan.title,
          plan.date,
          plan.venue,
          plan.cost,
          plan.description,
          plan.category,
          wishId,
          plan.capacity,
          plan.endDate,
          now,
        )
        .run();
      return json({ ok: true, id });
    }
    if (b.action === 'removeEvent') {
      const eventId = str(b.id, 1, 60);
      const removed = await db()
        .prepare(
          'DELETE FROM events WHERE id=? AND NOT EXISTS(SELECT 1 FROM email_deliveries WHERE event_id=events.id) AND NOT EXISTS(SELECT 1 FROM deliveries WHERE event_id=events.id) AND NOT EXISTS(SELECT 1 FROM event_attendance WHERE event_id=events.id)',
        )
        .bind(eventId)
        .run();
      if (!removed.meta.changes)
        return json(
          {
            error:
              'This plan has invitation attempts or attendance, or is no longer available. Keep its record and contact the members.',
          },
          409,
        );
      return json({ ok: true });
    }
    if (b.action === 'removeMessage') {
      await db().batch([
        db()
          .prepare('DELETE FROM reports WHERE message_id=?')
          .bind(str(b.id, 1, 60)),
        db().prepare('DELETE FROM messages WHERE id=?').bind(b.id),
      ]);
      return json({ ok: true });
    }
    if (b.action === 'removePhoto') {
      await bucket().delete(str(b.id, 1, 100));
      await db().prepare('DELETE FROM gallery WHERE id=?').bind(b.id).run();
      return json({ ok: true });
    }
    if (b.action === 'resolveReport') {
      // Report ids are "rm:"/"rw:" + a 32-char member id + ":" + a 36-char target
      // id (~74 chars), so the old 60-char cap rejected every dismissal.
      await db()
        .prepare('DELETE FROM reports WHERE id=?')
        .bind(str(b.id, 1, 150))
        .run();
      return json({ ok: true });
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    // Log every write failure so an outage is visible instead of silent. Business
    // rejections and infra errors share this throw channel without a marker, so
    // the status stays 400 (409 for a changed snapshot); telling them apart would
    // need errors tagged at their source — see docs/REMAINING_WORK_2026-12-10.md.
    console.error('momo write failed', e);
    if (e instanceof EmailRequestChanged) return json({ error: e.message }, 409);
    return json(
      {
        error:
          e instanceof Error && e.message.startsWith('Please')
            ? e.message
            : 'We could not save that. Please try again.',
      },
      400,
    );
  }
}

import { env } from 'cloudflare:workers';
import {
  db,
  identity,
  isAdmin,
  json,
  readBounded,
  sameOrigin,
  str,
} from '../../../lib/momo-server';
import { deleteMemberData } from '../../../lib/member-lifecycle';
import { securityEvent } from '../../../lib/ops-log.mjs';

const member = (value: unknown) => str(value, 1, 150);
const record = async (actor: string, action: string, subject: string, note: string | null = null) =>
  db()
    .prepare(
      'INSERT INTO admin_audit(id,actor_id,action,subject_id,note,created) VALUES(?,?,?,?,?,?)',
    )
    .bind(crypto.randomUUID(), actor, action, subject, note, Date.now())
    .run();
const securitySettings = () => env as unknown as Record<string, string | undefined>;

export async function GET(req: Request) {
  try {
    const user = await identity();
    if (!isAdmin(user)) {
      await securityEvent(req, 'admin_access_denied', 403, securitySettings());
      return json({ error: 'Host access is restricted.' }, 403);
    }
    const url = new URL(req.url),
      view = url.searchParams.get('view') || 'overview';
    if (view === 'overview') {
      const counts = await db()
        .prepare(
          "SELECT (SELECT COUNT(*) FROM member_controls WHERE status='active') AS active_members,(SELECT COUNT(*) FROM member_controls WHERE status='queued') AS queued,(SELECT COUNT(*) FROM profiles) AS profiles,(SELECT COUNT(*) FROM wishes) AS wishes,(SELECT COUNT(*) FROM wish_joins) AS gang_seats,(SELECT COUNT(*) FROM messages) AS messages,(SELECT COUNT(*) FROM reports) AS reports,(SELECT COUNT(*) FROM member_controls WHERE status='suspended') AS suspended,(SELECT COUNT(*) FROM event_attendance) AS attended,(SELECT COUNT(*) FROM sidekick_applications WHERE status='new') AS sidekick_notes",
        )
        .first();
      const audit = (
        await db()
          .prepare(
            'SELECT actor_id,action,subject_id,note,created FROM admin_audit ORDER BY created DESC LIMIT 30',
          )
          .all()
      ).results;
      return json({ counts, audit });
    }
    if (view === 'members') {
      const query = (url.searchParams.get('q') || '').trim().slice(0, 80),
        page = Math.min(100, Math.max(0, Number(url.searchParams.get('page') || 0) || 0));
      const match = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
      const filter =
        " WHERE COALESCE(p.nickname,'') LIKE ? ESCAPE '\\' OR mc.user_id LIKE ? ESCAPE '\\' OR COALESCE(i.phone,'') LIKE ? ESCAPE '\\' OR COALESCE(ei.email,'') LIKE ? ESCAPE '\\'";
      const base =
        ' FROM member_controls mc LEFT JOIN profiles p ON p.id=mc.user_id LEFT JOIN invites i ON i.user_id=mc.user_id LEFT JOIN email_invites ei ON ei.user_id=mc.user_id';
      const rows = (
        await db()
          .prepare(
            'SELECT mc.user_id AS id,p.nickname,p.avatar,p.age,p.gender,COALESCE(p.created,mc.updated) AS created,COALESCE(p.dm_opt_in,0) AS dm_opt_in,mc.status,mc.reason,i.phone,i.city,ei.email,ei.verified_at AS email_verified_at,(SELECT COUNT(*) FROM wish_joins j WHERE j.user_id=mc.user_id) AS gangs' +
              base +
              filter +
              ' ORDER BY created DESC,mc.user_id DESC LIMIT 50 OFFSET ?',
          )
          .bind(match, match, match, match, page * 50)
          .all()
      ).results;
      const total = await db()
        .prepare('SELECT COUNT(*) AS n' + base + filter)
        .bind(match, match, match, match)
        .first<{ n: number }>();
      return json({ members: rows, page, total: Number(total?.n || 0) });
    }
    if (view === 'gangs') {
      const rows = (
        await db()
          .prepare(
            'SELECT w.id,w.user_id,w.title,w.when_text,w.area,w.spots,w.status,w.created,p.nickname AS creator,(SELECT COUNT(*) FROM wish_joins j WHERE j.wish_id=w.id) AS joined FROM wishes w LEFT JOIN profiles p ON p.id=w.user_id ORDER BY w.created DESC LIMIT 100',
          )
          .all()
      ).results;
      return json({ gangs: rows });
    }
    if (view === 'gang') {
      const id = member(url.searchParams.get('id'));
      const wish = await db()
        .prepare('SELECT id,title,user_id,spots FROM wishes WHERE id=?')
        .bind(id)
        .first();
      if (!wish) return json({ error: 'Wish not found.' }, 404);
      const members = (
        await db()
          .prepare(
            'SELECT j.user_id,p.nickname,j.created FROM wish_joins j LEFT JOIN profiles p ON p.id=j.user_id WHERE j.wish_id=? ORDER BY j.created ASC LIMIT 500',
          )
          .bind(id)
          .all()
      ).results;
      return json({ wish, members });
    }
    if (view === 'attendance') {
      const eventId = member(url.searchParams.get('eventId'));
      const event = await db()
        .prepare('SELECT id,title,date,wish_id,capacity FROM events WHERE id=?')
        .bind(eventId)
        .first<{
          id: string;
          title: string;
          date: string;
          wish_id: string | null;
          capacity: number | null;
        }>();
      if (!event) return json({ error: 'Plan not found.' }, 404);
      // Build the roster from the people connected to this plan (gang members,
      // confirmed invitees, anyone already marked attended), then LEFT JOIN the
      // profile. A one-tap gang joiner who never created a chat profile still
      // appears, so the host can mark them attended and leave private notes.
      const eligible = (
        await db()
          .prepare(
            "SELECT u.id,p.nickname,COALESCE(mc.status,'active') AS status,a.attended_at FROM (" +
              'SELECT user_id AS id FROM wish_joins WHERE wish_id=? ' +
              "UNION SELECT user_id AS id FROM email_invites WHERE event_id=? AND status='confirmed' " +
              "UNION SELECT user_id AS id FROM invites WHERE event_id=? AND status='confirmed' " +
              'UNION SELECT user_id AS id FROM event_attendance WHERE event_id=?' +
              ') u LEFT JOIN profiles p ON p.id=u.id LEFT JOIN member_controls mc ON mc.user_id=u.id ' +
              'LEFT JOIN event_attendance a ON a.event_id=? AND a.user_id=u.id ' +
              'ORDER BY COALESCE(p.nickname,u.id) COLLATE NOCASE LIMIT 500',
          )
          .bind(event.wish_id || '', eventId, eventId, eventId, eventId)
          .all()
      ).results;
      const attended = eligible.filter(
        (r) => (r as { attended_at: number | null }).attended_at,
      ).length;
      return json({
        event,
        eligible,
        attended,
        capacity: event.capacity,
        canConfirm: Date.parse(event.date) <= Date.now(),
      });
    }
    if (view === 'messages') {
      const room = member(url.searchParams.get('room'));
      if (!['weekend', 'food', 'games'].includes(room) && !/^w_[0-9a-f-]{36}$/.test(room))
        return json({ error: 'Choose a community room.' }, 400);
      if (
        room.startsWith('w_') &&
        !(await db().prepare('SELECT id FROM wishes WHERE id=?').bind(room.slice(2)).first())
      )
        return json({ error: 'Gang not found.' }, 404);
      const messages = (
        await db()
          .prepare(
            'SELECT m.id,m.room,m.body,m.created,p.nickname FROM messages m LEFT JOIN profiles p ON p.id=m.user_id WHERE m.room=? ORDER BY m.created DESC LIMIT 100',
          )
          .bind(room)
          .all()
      ).results;
      return json({ room, messages });
    }
    if (view === 'sidekicks')
      return json({
        applications: (
          await db()
            .prepare(
              'SELECT user_id,email,city,help_with,about,status,created,updated FROM sidekick_applications ORDER BY updated DESC LIMIT 200',
            )
            .all()
        ).results,
      });
    return json({ error: 'Not found.' }, 404);
  } catch (e) {
    console.error('admin read failed', e);
    return json({ error: 'The host notebook could not load this section.' }, 503);
  }
}

export async function POST(req: Request) {
  try {
    if (!sameOrigin(req)) {
      await securityEvent(req, 'cross_origin_mutation_block', 403, securitySettings());
      return json({ error: 'Please submit from this site.' }, 403);
    }
    const user = await identity();
    if (!isAdmin(user)) {
      await securityEvent(req, 'admin_access_denied', 403, securitySettings());
      return json({ error: 'Host access is restricted.' }, 403);
    }
    const b = JSON.parse(new TextDecoder().decode(await readBounded(req, 5000)) || '{}');
    const actor = user!.userId,
      now = Date.now();
    if (b.action === 'memberStatus') {
      const id = member(b.userId),
        status = b.status;
      if (id === actor)
        return json({ error: 'Use another host account to moderate your own account.' }, 400);
      if (!['active', 'queued', 'suspended'].includes(status))
        return json({ error: 'Choose active, queued or suspended.' }, 400);
      if (
        !(await db()
          .prepare('SELECT user_id FROM member_controls WHERE user_id=?')
          .bind(id)
          .first())
      )
        return json({ error: 'Member not found.' }, 404);
      const reason =
        status === 'active'
          ? null
          : typeof b.reason === 'string' && b.reason.trim()
            ? str(b.reason, 3, 160)
            : status === 'queued'
              ? 'Waiting for the next pilot seat.'
              : null;
      if (status === 'suspended' && !reason)
        return json({ error: 'Add a reason for suspension.' }, 400);
      await db()
        .prepare(
          'INSERT INTO member_controls(user_id,status,reason,updated) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,reason=excluded.reason,updated=excluded.updated',
        )
        .bind(id, status, reason, now)
        .run();
      await record(actor, 'member:' + status, id, reason);
      return json({ ok: true });
    }
    if (b.action === 'memberNickname') {
      const id = member(b.userId),
        nickname = str(b.nickname, 2, 30);
      const nicknameKey = nickname.normalize('NFKC').toLocaleLowerCase('en');
      const owner = await db()
        .prepare('SELECT user_id FROM nickname_claims WHERE nickname_key=?')
        .bind(nicknameKey)
        .first<{ user_id: string }>();
      if (owner && owner.user_id !== id)
        return json({ error: 'That nickname is already in use.' }, 409);
      if (!owner)
        await db()
          .prepare(
            'INSERT INTO nickname_claims(nickname_key,user_id) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET nickname_key=excluded.nickname_key',
          )
          .bind(nicknameKey, id)
          .run();
      const result = await db()
        .prepare('UPDATE profiles SET nickname=? WHERE id=?')
        .bind(nickname, id)
        .run();
      if (!result.meta.changes) return json({ error: 'Member not found.' }, 404);
      await record(actor, 'member:nickname', id);
      return json({ ok: true });
    }
    if (b.action === 'hostMessage') {
      const id = member(b.userId),
        body = str(b.body, 1, 500);
      if (
        !(await db()
          .prepare('SELECT user_id FROM member_controls WHERE user_id=?')
          .bind(id)
          .first())
      )
        return json({ error: 'Member not found.' }, 404);
      await db()
        .prepare('INSERT INTO host_messages(id,user_id,body,created) VALUES(?,?,?,?)')
        .bind(crypto.randomUUID(), id, body, now)
        .run();
      await record(actor, 'member:message', id);
      return json({ ok: true });
    }
    if (b.action === 'sidekickStatus') {
      const id = member(b.userId),
        status = String(b.status || '');
      if (!['new', 'contacted', 'closed'].includes(status))
        return json({ error: 'Choose new, contacted or closed.' }, 400);
      const changed = await db()
        .prepare('UPDATE sidekick_applications SET status=?,updated=? WHERE user_id=?')
        .bind(status, now, id)
        .run();
      if (!changed.meta.changes) return json({ error: 'Application not found.' }, 404);
      await record(actor, 'sidekick:' + status, id);
      return json({ ok: true });
    }
    if (b.action === 'deleteMember') {
      const id = member(b.userId),
        seat = await db()
          .prepare('SELECT user_id FROM member_controls WHERE user_id=?')
          .bind(id)
          .first(),
        current = await db()
          .prepare('SELECT nickname FROM profiles WHERE id=?')
          .bind(id)
          .first<{ nickname: string }>();
      if (id === actor)
        return json({ error: 'Use your own account controls to delete your seat.' }, 400);
      if (!seat && !current) return json({ error: 'Member not found.' }, 404);
      if (b.confirmNickname !== (current?.nickname || 'REMOVE'))
        return json(
          {
            error: current
              ? 'Type the exact nickname to confirm removal.'
              : 'Type REMOVE to confirm removal.',
          },
          400,
        );
      await deleteMemberData(id, now);
      await record(actor, 'member:deleted', 'deleted-member');
      return json({ ok: true });
    }
    if (b.action === 'gangSize') {
      const id = member(b.wishId),
        spots = Number(b.spots);
      if (!Number.isInteger(spots) || spots < 2 || spots > 500)
        return json({ error: 'Choose a group size from 2 to 500.' }, 400);
      const wish = await db().prepare('SELECT id FROM wishes WHERE id=?').bind(id).first();
      if (!wish) return json({ error: 'Wish not found.' }, 404);
      const resized = await db()
        .prepare(
          "UPDATE wishes SET spots=?,status=CASE WHEN ?<=(SELECT COUNT(*) FROM wish_joins WHERE wish_id=?) THEN 'ready' ELSE 'open' END WHERE id=? AND ?>=(SELECT COUNT(*) FROM wish_joins WHERE wish_id=?)",
        )
        .bind(spots, spots, id, id, spots, id)
        .run();
      if (!resized.meta.changes)
        return json({ error: 'Group size cannot be below the number already in the gang.' }, 409);
      await record(actor, 'gang:size', id, String(spots));
      return json({ ok: true });
    }
    if (b.action === 'removeGangMember') {
      const wishId = member(b.wishId),
        id = member(b.userId);
      const wish = await db()
        .prepare('SELECT user_id FROM wishes WHERE id=?')
        .bind(wishId)
        .first<{ user_id: string }>();
      if (!wish) return json({ error: 'Wish not found.' }, 404);
      if (wish.user_id === id)
        return json({ error: 'Remove the wish itself to remove its creator.' }, 400);
      const removed = await db()
        .prepare('DELETE FROM wish_joins WHERE wish_id=? AND user_id=?')
        .bind(wishId, id)
        .run();
      if (!removed.meta.changes) return json({ error: 'Member is not in this gang.' }, 404);
      await db()
        .prepare(
          "UPDATE wishes SET status=CASE WHEN (SELECT COUNT(*) FROM wish_joins WHERE wish_id=?)>=spots THEN 'ready' ELSE 'open' END WHERE id=?",
        )
        .bind(wishId, wishId)
        .run();
      await record(actor, 'gang:remove', wishId, id);
      return json({ ok: true });
    }
    if (b.action === 'attendance') {
      const eventId = member(b.eventId),
        id = member(b.userId);
      const event = await db()
        .prepare('SELECT id,date,wish_id,capacity FROM events WHERE id=?')
        .bind(eventId)
        .first<{ date: string; wish_id: string | null; capacity: number | null }>();
      if (!event) return json({ error: 'Plan not found.' }, 404);
      if (Date.parse(event.date) > now)
        return json({ error: 'Attendance can be recorded after the meetup begins.' }, 400);
      if (b.attended === true) {
        // Eligibility is checked without requiring a chat profile, so a one-tap
        // gang joiner (who never set a nickname/age) can still be marked attended.
        const eligible = await db()
          .prepare(
            "SELECT ? AS id WHERE COALESCE((SELECT status FROM member_controls WHERE user_id=?),'active')='active' AND (EXISTS (SELECT 1 FROM wish_joins j WHERE j.user_id=? AND j.wish_id=?) OR EXISTS (SELECT 1 FROM email_invites ei WHERE ei.user_id=? AND ei.event_id=? AND ei.status='confirmed') OR EXISTS (SELECT 1 FROM invites i WHERE i.user_id=? AND i.event_id=? AND i.status='confirmed'))",
          )
          .bind(id, id, id, event.wish_id || '', id, eventId, id, eventId)
          .first();
        if (!eligible)
          return json(
            { error: 'Member must be in this gang or have a confirmed request for this plan.' },
            403,
          );
        // Enforce the planned capacity (guided plans only; legacy plans have none).
        const capacity = Number(event.capacity);
        if (Number.isInteger(capacity) && capacity > 0) {
          const already = await db()
            .prepare('SELECT 1 AS n FROM event_attendance WHERE event_id=? AND user_id=?')
            .bind(eventId, id)
            .first();
          if (!already) {
            const count = await db()
              .prepare('SELECT COUNT(*) AS n FROM event_attendance WHERE event_id=?')
              .bind(eventId)
              .first<{ n: number }>();
            if (Number(count?.n) >= capacity)
              return json(
                {
                  error:
                    'This plan is at its planned capacity. Raise the capacity before adding more people.',
                },
                409,
              );
          }
        }
        await db()
          .prepare(
            'INSERT OR IGNORE INTO event_attendance(id,event_id,user_id,confirmed_by,attended_at) VALUES(?,?,?,?,?)',
          )
          .bind(eventId + ':' + id, eventId, id, actor, now)
          .run();
      } else if (b.attended === false)
        await db()
          .prepare('DELETE FROM event_attendance WHERE event_id=? AND user_id=?')
          .bind(eventId, id)
          .run();
      else return json({ error: 'Choose an attendance action.' }, 400);
      await record(actor, b.attended ? 'attendance:confirmed' : 'attendance:removed', eventId, id);
      return json({ ok: true });
    }
    if (b.action === 'eventUpdate') {
      const id = member(b.eventId),
        date = str(b.date, 10, 35);
      if (!Number.isFinite(Date.parse(date))) return json({ error: 'Choose a valid date.' }, 400);
      const event = await db().prepare('SELECT id FROM events WHERE id=?').bind(id).first();
      if (!event) return json({ error: 'Plan not found.' }, 404);
      const changed = await db()
        .prepare(
          'UPDATE events SET title=?,date=?,venue=?,cost=?,description=?,category=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM email_deliveries WHERE event_id=events.id) AND NOT EXISTS(SELECT 1 FROM deliveries WHERE event_id=events.id) AND NOT EXISTS(SELECT 1 FROM event_attendance WHERE event_id=events.id)',
        )
        .bind(
          str(b.title, 3, 100),
          date,
          str(b.venue, 3, 150),
          str(b.cost, 1, 100),
          str(b.description, 5, 1000),
          str(b.category, 2, 30),
          id,
        )
        .run();
      if (!changed.meta.changes)
        return json(
          {
            error:
              'This plan already has invitation attempts or attendance. Contact people before changing its details.',
          },
          409,
        );
      await record(actor, 'event:updated', id);
      return json({ ok: true });
    }
    return json({ error: 'Unknown host action.' }, 400);
  } catch (e) {
    return json(
      {
        error:
          e instanceof Error && e.message.startsWith('Please')
            ? e.message
            : 'The host notebook could not save that change.',
      },
      400,
    );
  }
}

'use client';
import { useEffect, useState, FormEvent } from 'react';

type Plan = {
  id: string;
  title: string;
  date: string;
  venue: string;
  cost: string;
  description: string;
  category: string;
};
type Member = {
  id: string;
  nickname: string;
  avatar: number;
  age?: number | null;
  gender?: string | null;
  created: number;
  dm_opt_in: number;
  status: string;
  reason?: string | null;
  phone?: string | null;
  city?: string | null;
  email?: string | null;
  email_verified_at?: number | null;
  gangs: number;
};
type Gang = {
  id: string;
  user_id: string;
  title: string;
  when_text: string;
  area: string;
  spots: number;
  joined: number;
  status: string;
  creator?: string;
};
type GangDetail = {
  wish: { id: string; title: string; user_id: string; spots: number };
  members: { user_id: string; nickname: string; created: number }[];
};
type Attendance = {
  event: Pick<Plan, 'id' | 'title' | 'date'>;
  canConfirm: boolean;
  eligible: { id: string; nickname: string; status: string; attended_at: number | null }[];
};
type Message = { id: string; nickname: string | null; body: string; created: number };
type Sidekick = {
  user_id: string;
  email: string;
  city: string;
  help_with: string;
  about: string;
  status: string;
  created: number;
  updated: number;
};
type Summary = {
  counts: Record<string, number>;
  audit: {
    actor_id: string;
    action: string;
    subject_id: string;
    note: string | null;
    created: number;
  }[];
};

async function adminGet<T>(view: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL('/api/admin', location.origin);
  url.searchParams.set('view', view);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const res = await fetch(url, { cache: 'no-store' }),
    body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw Error(body.error || 'The host notebook could not load this section.');
  return body as T;
}
async function adminPost(action: string, data: Record<string, unknown>) {
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  });
  const body = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok) throw Error(body.error || 'The host notebook could not save that change.');
  return body;
}
const indiaInput = (date: string) =>
  new Date(date)
    .toLocaleString('sv-SE', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replace(' ', 'T');

export default function AdminConsole({
  events,
  busy,
  run,
  notify,
  community,
  reloadCommunity,
}: {
  events: Plan[];
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  notify: (s: string) => void;
  community: (action: string, data: Record<string, unknown>) => Promise<unknown>;
  reloadCommunity: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<Summary | null>(null),
    [members, setMembers] = useState<Member[]>([]),
    [memberTotal, setMemberTotal] = useState(0),
    [memberPage, setMemberPage] = useState(0),
    [search, setSearch] = useState(''),
    [gangs, setGangs] = useState<Gang[]>([]),
    [gang, setGang] = useState<GangDetail | null>(null),
    [eventId, setEventId] = useState(''),
    [attendance, setAttendance] = useState<Attendance | null>(null),
    [room, setRoom] = useState('weekend'),
    [messages, setMessages] = useState<Message[]>([]),
    [error, setError] = useState('');
  const [sidekicks, setSidekicks] = useState<Sidekick[]>([]);
  useEffect(() => {
    let live = true;
    Promise.all([
      adminGet<Summary>('overview'),
      adminGet<{ members: Member[]; total: number }>('members'),
      adminGet<{ gangs: Gang[] }>('gangs'),
    ])
      .then(([overview, people, groups]) => {
        if (live) {
          setSummary(overview);
          setMembers(people.members);
          setMemberTotal(people.total);
          setGangs(groups.gangs);
        }
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load host controls.');
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!eventId) return;
    let live = true;
    adminGet<Attendance>('attendance', { eventId })
      .then((data) => {
        if (live) setAttendance(data);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load attendance.');
      });
    return () => {
      live = false;
    };
  }, [eventId]);
  useEffect(() => {
    let live = true;
    adminGet<{ messages: Message[] }>('messages', { room })
      .then((data) => {
        if (live) setMessages(data.messages);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load messages.');
      });
    return () => {
      live = false;
    };
  }, [room]);
  useEffect(() => {
    let live = true;
    adminGet<{ applications: Sidekick[] }>('sidekicks')
      .then((data) => {
        if (live) setSidekicks(data.applications);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load sidekick notes.');
      });
    return () => {
      live = false;
    };
  }, []);
  const refreshSummary = async () => setSummary(await adminGet<Summary>('overview'));
  const refreshMembers = async (q = search, page = memberPage) => {
    const data = await adminGet<{ members: Member[]; total: number }>('members', {
      q,
      page: String(page),
    });
    setMembers(data.members);
    setMemberTotal(data.total);
    setMemberPage(page);
  };
  const refreshGangs = async () => setGangs((await adminGet<{ gangs: Gang[] }>('gangs')).gangs);
  const refreshGang = async (id: string) => setGang(await adminGet<GangDetail>('gang', { id }));
  const refreshAttendance = async (id = eventId) => {
    if (id) setAttendance(await adminGet<Attendance>('attendance', { eventId: id }));
  };
  const refreshMessages = async (id = room) =>
    setMessages((await adminGet<{ messages: Message[] }>('messages', { room: id })).messages);
  const refreshSidekicks = async () =>
    setSidekicks((await adminGet<{ applications: Sidekick[] }>('sidekicks')).applications);
  const change = (work: () => Promise<void>, notice: string) =>
    run(async () => {
      await work();
      await refreshSummary();
      notify(notice);
    });
  const memberSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(async () => refreshMembers(search, 0));
  };
  return (
    <section className="admin-console" aria-labelledby="admin-console-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">ALL IN ONE PLACE</span>
          <h2 id="admin-console-title">The host controls.</h2>
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await Promise.all([refreshSummary(), refreshMembers(), refreshGangs()]);
              notify('Host controls refreshed.');
            })
          }
        >
          Refresh controls
        </button>
      </div>
      <p>
        Only the signed-in host sees contact details and moderation controls. Private notes appear
        here when someone reports a message.
      </p>
      {error && (
        <p role="alert" className="hint">
          {error}
        </p>
      )}
      {summary && (
        <>
          <div className="admin-counts">
            {Object.entries(summary.counts).map(([label, value]) => (
              <div className="host-inbox-card" key={label}>
                <strong>{value}</strong>
                <span>{label.replace('_', ' ')}</span>
              </div>
            ))}
          </div>
          <details>
            <summary>Recent host changes</summary>
            {summary.audit.length ? (
              <ul>
                {summary.audit.map((a, i) => (
                  <li key={i}>
                    {a.action} · {a.subject_id} ·{' '}
                    {new Date(a.created).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    {a.note ? ' · ' + a.note : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No host changes recorded yet.</p>
            )}
          </details>
        </>
      )}

      <section className="connection-state" aria-labelledby="admin-members">
        <h3 id="admin-members">Members and contact details</h3>
        <p>
          Search every device seat, profile and consented contact request. A suspended seat cannot
          post, join a gang or use private notes. A new device seat is a new identity, so this is
          account moderation rather than phone-level banning.
        </p>
        <form className="admin-search" onSubmit={memberSearch}>
          <label>
            Find a member
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nickname, seat ID, email or phone"
            />
          </label>
          <button className="button" disabled={busy}>
            Search
          </button>
        </form>
        <p className="hint">
          {memberTotal} matching members · page {memberPage + 1}
        </p>
        <div className="admin-list">
          {members.map((m) => (
            <article className="host-inbox-card" key={m.id}>
              <div className="section-head">
                <h4>{m.nickname || 'Unnamed seat'}</h4>
                <span className="status-badge">{m.status}</span>
              </div>
              <dl>
                <dt>Seat ID</dt>
                <dd>{m.id}</dd>
                <dt>Age</dt>
                <dd>{m.age || 'Not provided'}</dd>
                <dt>Gender</dt>
                <dd>{m.gender || 'Not provided'}</dd>
                <dt>Email</dt>
                <dd>
                  {m.email || 'Not provided'}
                  {m.email_verified_at ? ' · confirmed' : ''}
                </dd>
                <dt>Phone</dt>
                <dd>{m.phone || 'Not provided'}</dd>
                <dt>City</dt>
                <dd>{m.city || 'Not provided'}</dd>
                <dt>Gangs</dt>
                <dd>{m.gangs}</dd>
                <dt>Private notes</dt>
                <dd>{m.dm_opt_in ? 'Opted in' : 'Off'}</dd>
              </dl>
              <details>
                <summary>Manage {m.nickname || 'unnamed seat'}</summary>
                {m.nickname && (
                  <form
                    className="admin-inline"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void change(async () => {
                        await adminPost('memberNickname', {
                          userId: m.id,
                          nickname: f.get('nickname'),
                        });
                        await refreshMembers();
                      }, 'Nickname updated.');
                    }}
                  >
                    <label>
                      Display nickname
                      <input
                        name="nickname"
                        defaultValue={m.nickname}
                        minLength={2}
                        maxLength={30}
                        required
                      />
                    </label>
                    <button className="button small" disabled={busy}>
                      Save nickname
                    </button>
                  </form>
                )}
                <form
                  className="admin-inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void change(async () => {
                      await adminPost('memberStatus', {
                        userId: m.id,
                        status: f.get('status'),
                        reason: f.get('reason'),
                      });
                      await refreshMembers();
                    }, 'Member status updated.');
                  }}
                >
                  <label>
                    Access
                    <select name="status" defaultValue={m.status}>
                      <option value="active">Active</option>
                      <option value="queued">Waiting queue</option>
                      <option value="suspended">Suspend</option>
                    </select>
                  </label>
                  <label>
                    Reason
                    <input
                      name="reason"
                      maxLength={160}
                      defaultValue={m.reason || ''}
                      placeholder="Required for suspension"
                    />
                  </label>
                  <button className="button small" disabled={busy}>
                    Save access
                  </button>
                </form>
                <details>
                  <summary>Remove this member and their data</summary>
                  <p className="hint">
                    This removes their profile, requests, attendance, wishes and conversations. Type
                    the exact nickname, or REMOVE for an unnamed seat.
                  </p>
                  <form
                    className="admin-inline"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void change(async () => {
                        await adminPost('deleteMember', {
                          userId: m.id,
                          confirmNickname: f.get('confirmNickname'),
                        });
                        await Promise.all([refreshMembers(), refreshGangs(), reloadCommunity()]);
                      }, 'Member data removed.');
                    }}
                  >
                    <label>
                      Confirm removal
                      <input name="confirmNickname" required autoComplete="off" />
                    </label>
                    <button className="button small" disabled={busy}>
                      Remove member
                    </button>
                  </form>
                </details>
              </details>
            </article>
          ))}
          {!members.length && <p>No matching seats.</p>}
        </div>
        <div className="actions">
          <button
            className="button small"
            disabled={busy || memberPage === 0}
            onClick={() => run(async () => refreshMembers(search, memberPage - 1))}
          >
            Previous
          </button>
          <button
            className="button small"
            disabled={busy || (memberPage + 1) * 50 >= memberTotal}
            onClick={() => run(async () => refreshMembers(search, memberPage + 1))}
          >
            Next
          </button>
        </div>
      </section>

      <section className="connection-state" aria-labelledby="admin-gangs">
        <h3 id="admin-gangs">Gangs and group size</h3>
        <p>
          Members join wishes themselves. Hosts can adjust capacity and remove someone from a gang
          when needed.
        </p>
        <div className="admin-list">
          {gangs.map((g) => (
            <article className="manage-row" key={g.id}>
              <span>
                <b>{g.title}</b> · {g.joined}/{g.spots} people · {g.creator || 'former member'}
              </span>
              <button
                className="button small"
                disabled={busy}
                onClick={() => run(async () => refreshGang(g.id))}
              >
                Manage gang
              </button>
            </article>
          ))}
          {!gangs.length && <p>No active wishes yet.</p>}
        </div>
        {gang && (
          <div className="host-inbox-card">
            <h4>{gang.wish.title}</h4>
            <form
              className="admin-inline"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void change(async () => {
                  await adminPost('gangSize', {
                    wishId: gang.wish.id,
                    spots: Number(f.get('spots')),
                  });
                  await Promise.all([refreshGangs(), refreshGang(gang.wish.id), reloadCommunity()]);
                }, 'Gang size updated.');
              }}
            >
              <label>
                Group size
                <input
                  name="spots"
                  type="number"
                  min={2}
                  max={500}
                  defaultValue={gang.wish.spots}
                  required
                />
              </label>
              <button className="button small" disabled={busy}>
                Save size
              </button>
            </form>
            <ul>
              {gang.members.map((m) => (
                <li key={m.user_id}>
                  {m.nickname || 'Former member'}{' '}
                  {m.user_id === gang.wish.user_id ? (
                    '· wish maker'
                  ) : (
                    <button
                      className="textbutton"
                      disabled={busy}
                      onClick={() =>
                        change(async () => {
                          await adminPost('removeGangMember', {
                            wishId: gang.wish.id,
                            userId: m.user_id,
                          });
                          await Promise.all([
                            refreshGangs(),
                            refreshGang(gang.wish.id),
                            reloadCommunity(),
                          ]);
                        }, 'Member removed from this gang.')
                      }
                    >
                      Remove from gang
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <button className="textbutton" onClick={() => setGang(null)}>
              Close gang controls
            </button>
          </div>
        )}
      </section>

      <section className="connection-state" aria-labelledby="admin-attendance">
        <h3 id="admin-attendance">Confirmed attendance</h3>
        <p>
          Record who actually came after the meetup begins. Two people can open private notes only
          when both opt in and attended the same plan.
        </p>
        <label>
          Meetup
          <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">Choose a plan</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        {attendance && attendance.event.id === eventId && (
          <div className="admin-list">
            {attendance.eligible.map((m) => (
              <div className="manage-row" key={m.id}>
                <span>
                  {m.nickname} · {m.status} · {m.attended_at ? 'attended' : 'not recorded'}
                </span>
                <button
                  className="button small"
                  disabled={busy || (!m.attended_at && !attendance.canConfirm)}
                  onClick={() =>
                    change(
                      async () => {
                        await adminPost('attendance', {
                          eventId,
                          userId: m.id,
                          attended: !m.attended_at,
                        });
                        await refreshAttendance();
                      },
                      m.attended_at ? 'Attendance removed.' : 'Attendance recorded.',
                    )
                  }
                >
                  {m.attended_at ? 'Undo attendance' : 'Mark attended'}
                </button>
              </div>
            ))}
            {!attendance.eligible.length && (
              <p>No members with a gang seat or confirmed request for this plan.</p>
            )}
          </div>
        )}
      </section>

      <section className="connection-state" aria-labelledby="admin-events">
        <h3 id="admin-events">Edit a published plan</h3>
        <p>
          Changes are blocked once an invitation was attempted or attendance was recorded. Contact
          members directly if a sent plan changes.
        </p>
        {events.map((e) => (
          <details key={e.id}>
            <summary>{e.title}</summary>
            <form
              className="admin-event-form"
              onSubmit={(ev) => {
                ev.preventDefault();
                const f = new FormData(ev.currentTarget);
                void change(async () => {
                  await adminPost('eventUpdate', {
                    eventId: e.id,
                    title: f.get('title'),
                    date: String(f.get('date')) + ':00+05:30',
                    venue: f.get('venue'),
                    cost: f.get('cost'),
                    description: f.get('description'),
                    category: f.get('category'),
                  });
                  await reloadCommunity();
                }, 'Plan updated.');
              }}
            >
              <label>
                Name
                <input name="title" defaultValue={e.title} required minLength={3} maxLength={100} />
              </label>
              <label>
                Date and time (India)
                <input
                  name="date"
                  type="datetime-local"
                  defaultValue={indiaInput(e.date)}
                  required
                />
              </label>
              <label>
                Public venue
                <input name="venue" defaultValue={e.venue} required minLength={3} maxLength={150} />
              </label>
              <label>
                Full cost
                <input name="cost" defaultValue={e.cost} required maxLength={100} />
              </label>
              <label>
                Category
                <input
                  name="category"
                  defaultValue={e.category}
                  required
                  minLength={2}
                  maxLength={30}
                />
              </label>
              <label>
                Plan details
                <textarea
                  name="description"
                  defaultValue={e.description}
                  required
                  minLength={5}
                  maxLength={1000}
                />
              </label>
              <button className="button small" disabled={busy}>
                Save plan
              </button>
            </form>
          </details>
        ))}
        {!events.length && <p>Publish a plan below to manage it here.</p>}
      </section>

      <section className="connection-state" aria-labelledby="admin-chat">
        <h3 id="admin-chat">Community chat</h3>
        <p>
          Review public and gang rooms. Private notes appear in reports when a member flags one.
        </p>
        <label>
          Room
          <select value={room} onChange={(e) => setRoom(e.target.value)}>
            <option value="weekend">The weekend table</option>
            <option value="food">Food & tiny obsessions</option>
            <option value="games">Just one more game</option>
            {gangs.map((g) => (
              <option key={g.id} value={'w_' + g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </label>
        <div className="admin-list">
          {messages.map((m) => (
            <article className="manage-row" key={m.id}>
              <span>
                <b>{m.nickname || 'Former member'}</b> · {m.body}
              </span>
              <button
                className="textbutton"
                disabled={busy}
                onClick={() =>
                  change(async () => {
                    await community('removeMessage', { id: m.id });
                    await refreshMessages();
                  }, 'Message removed.')
                }
              >
                Remove message
              </button>
            </article>
          ))}
          {!messages.length && <p>No messages in this room.</p>}
        </div>
        <button
          className="button small"
          disabled={busy}
          onClick={() => run(async () => refreshMessages())}
        >
          Refresh messages
        </button>
      </section>

      <section className="connection-state" aria-labelledby="admin-pilot">
        <h3 id="admin-pilot">Pilot seats and host notes</h3>
        <p>
          Move any seat between active, waiting and suspended access. A host note appears privately
          on that person’s next visit.
        </p>
        <div className="admin-list">
          {members.map((m) => (
            <article className="host-inbox-card" key={'pilot-' + m.id}>
              <div className="section-head">
                <h4>{m.nickname || 'Unnamed seat'}</h4>
                <span className="status-badge">{m.status}</span>
              </div>
              <form
                className="admin-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void change(async () => {
                    await adminPost('memberStatus', {
                      userId: m.id,
                      status: f.get('status'),
                      reason: f.get('reason'),
                    });
                    await refreshMembers();
                  }, 'Pilot access updated.');
                }}
              >
                <label>
                  Access
                  <select name="status" defaultValue={m.status}>
                    <option value="active">Active</option>
                    <option value="queued">Waiting queue</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </label>
                <label>
                  Private reason
                  <input
                    name="reason"
                    maxLength={160}
                    defaultValue={m.reason || ''}
                    placeholder="Why this seat is waiting or paused"
                  />
                </label>
                <button className="button small" disabled={busy}>
                  Save access
                </button>
              </form>
              <form
                className="admin-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    f = new FormData(form);
                  void change(async () => {
                    await adminPost('hostMessage', { userId: m.id, body: f.get('body') });
                    form.reset();
                  }, 'Private host note saved.');
                }}
              >
                <label>
                  Message this member
                  <textarea
                    name="body"
                    minLength={1}
                    maxLength={500}
                    required
                    placeholder="A short private note from the host"
                  />
                </label>
                <button className="button small" disabled={busy}>
                  Send in site
                </button>
              </form>
            </article>
          ))}
        </div>
      </section>

      <section className="connection-state" aria-labelledby="admin-sidekicks">
        <h3 id="admin-sidekicks">Sidekick applications</h3>
        <p>
          These are conversation requests. Reviewing one does not grant any product role or member
          privilege.
        </p>
        <div className="admin-list">
          {sidekicks.map((s) => (
            <article className="host-inbox-card" key={s.user_id}>
              <div className="section-head">
                <h4>{s.help_with}</h4>
                <span className="status-badge">{s.status}</span>
              </div>
              <dl>
                <dt>Email</dt>
                <dd>{s.email}</dd>
                <dt>City</dt>
                <dd>{s.city}</dd>
                <dt>About</dt>
                <dd>{s.about}</dd>
              </dl>
              <select
                aria-label="Sidekick application status"
                value={s.status}
                disabled={busy}
                onChange={(e) =>
                  change(async () => {
                    await adminPost('sidekickStatus', {
                      userId: s.user_id,
                      status: e.target.value,
                    });
                    await refreshSidekicks();
                  }, 'Sidekick note updated.')
                }
              >
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="closed">Closed</option>
              </select>
            </article>
          ))}
          {!sidekicks.length && <p>No sidekick notes yet.</p>}
        </div>
      </section>
    </section>
  );
}

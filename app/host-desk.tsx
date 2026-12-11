'use client';
import { useState, type FormEvent } from 'react';
import { EmailInbox } from './email-invitations';
import AdminConsole from './admin-console';
import HostPlanForm from './host-plan-form';
import PlanPromotion from './plan-promotion';
import { usePublishedPlan } from './use-published-plan';
import { ShieldCheck, Download, MessageCircle } from 'lucide-react';
import { useBrand } from './brand';
import { downloadInvitation } from './invitation';
import type { Run } from './client';
import type { CommunityData, HostInvite, HostState, InvitationReadiness } from './community-types';
import type { WishData } from './wishes';
type CommunityApi = <T = unknown>(action: string, data?: Record<string, unknown>) => Promise<T>;
type HostDeskProps = {
  data: CommunityData;
  host: HostState | null;
  photos: boolean;
  busy: boolean;
  run: Run;
  api: CommunityApi;
  load: () => Promise<void>;
  loadHost: () => Promise<void>;
  upload: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  notify: (message: string) => void;
};
export default function HostDesk({
  data,
  host,
  photos,
  busy,
  run,
  api,
  load,
  loadHost,
  upload,
  notify,
}: HostDeskProps) {
  const [selected, setSelected] = useState(''),
    [query, setQuery] = useState(''),
    [plan, setPlan] = useState<WishData | null>(null),
    [readiness, setReadiness] = useState<InvitationReadiness | null>(null);
  const { theme } = useBrand();
  const listedEvent = selected ? data.events.find((e) => e.id === selected) : data.events[0];
  const selectedPlan = usePublishedPlan(selected || null, !!selected && !listedEvent);
  const event = listedEvent || selectedPlan.event || undefined;
  const refresh = async () => {
    await load();
    await loadHost();
  };
  function draft(i: HostInvite) {
    if (!event) throw Error('Publish a real plan first.');
    return `Hey ${i.nickname || 'there'}! Kal milte hain?\n\n${event.title}\n${new Date(event.date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST\n${event.venue}\nFull cost: ${event.cost}\n\n${event.description}\n\nWant to come? Reply YES and we’ll confirm the seat. No need to reply if this weekend isn’t for you. Reply STOP to leave the invite list.\n, Momo, ${i.food_theme === 'menu' ? 'the whole-menu edition' : 'different fillings, same table'}`;
  }
  return (
    <main id="main-content" tabIndex={-1} className="section">
      <span className="eyebrow">THE HOST’S NOTEBOOK</span>
      <h1 className="page-title">
        The plans.
        <br />
        <em>The people. The inbox.</em>
      </h1>
      {!host ? (
        <p>Opening the notebook…</p>
      ) : host.error ? (
        <div className="form-card">
          <ShieldCheck />
          <h3>This page is for the host.</h3>
          <p>Open the direct host URL and use the site owner credentials.</p>
        </div>
      ) : (
        <>
          <div className="host-intro">
            <span className="host-count">
              {host.invites.length + (host.emailInvites?.length || 0)}
            </span>
            <div>
              <h3>requests loaded in your notebook</h3>
              <p>
                This is where the website’s invite form lands. A saved request is not an email, a
                WhatsApp message, or a confirmed booking.
              </p>
            </div>
          </div>
          <AdminConsole
            events={data.events}
            busy={busy}
            run={run}
            notify={notify}
            community={api}
            reloadCommunity={load}
          />
          <div className="host-grid">
            <label>
              Selected published plan
              <select
                value={selected || data.events[0]?.id || ''}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setReadiness(null);
                }}
              >
                {!data.events.length && !selected && <option value="">Publish a plan first</option>}
                {selected && !listedEvent && (
                  <option value={selected}>
                    {selectedPlan.state === 'loading'
                      ? 'Opening selected plan…'
                      : event?.title || 'Selected plan unavailable'}
                  </option>
                )}
                {data.events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <PlanPromotion event={event} />
          <EmailInbox
            key={event?.id || 'no-event'}
            host={host}
            event={event}
            busy={busy}
            run={run}
            loadHost={loadHost}
            notify={notify}
            onSelectPlan={(id) => {
              setSelected(id);
              setReadiness(null);
            }}
          />
          <details className="future-channel">
            <summary>WhatsApp · future channel and existing requests</summary>
            <section className="connection-state">
              <h2>WhatsApp · {host.whatsapp?.configured ? 'configured' : 'setup needed'}</h2>
              <p>
                {host.whatsapp?.configured
                  ? 'Send a reviewed invitation with the approved Meta template. Delivery status updates from the signed webhook.'
                  : 'No WhatsApp invitation has been sent by this connection. The code is ready, but your business sender and credentials are not connected.'}
              </p>
              {!host.whatsapp?.configured && (
                <>
                  <ol>
                    <li>
                      Set up your business sender in Meta and approve the invitation template.
                    </li>
                    <li>
                      Add the credentials in private hosting settings. Never put tokens in a message
                      or the public source.
                    </li>
                    <li>
                      Make the webhook reachable by Meta, verify it, and validate recipient phone
                      ownership.
                    </li>
                  </ol>
                  <details>
                    <summary>Connection checklist</summary>
                    <ul>
                      {host.whatsapp?.missing.map((key) => (
                        <li key={key}>{key}</li>
                      ))}
                    </ul>
                    <p>
                      Callback path: <code>/api/whatsapp/webhook</code>. If this deployment is
                      private, Meta cannot reach it directly. Keep sending disabled until Meta
                      verifies a public callback and signed receipts are tested.
                    </p>
                  </details>
                  <a className="hand-link" href="/creative/whatsapp-setup.md" download>
                    Download the setup guide
                  </a>
                </>
              )}
            </section>
            <div className="section-head">
              <div>
                <span className="eyebrow">INVITE REQUESTS</span>
                <h2>The notes people left.</h2>
              </div>
              <button className="button" disabled={busy} onClick={() => run(refresh)}>
                Refresh inbox
              </button>
            </div>
            <div className="host-grid">
              <label>
                Find a request
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Nickname, city, or last phone digits"
                />
              </label>
            </div>
            <section className="connection-state">
              <h2>Check the invitation list.</h2>
              <p>
                Preview the selected plan’s list before any automation. This check never sends a
                message.
              </p>
              <button
                className="button"
                disabled={busy || !event}
                onClick={() =>
                  run(async () => {
                    if (!event) throw Error('Choose a published plan first.');
                    setReadiness(
                      await api<InvitationReadiness>('previewInvitations', { eventId: event.id }),
                    );
                  })
                }
              >
                Preview invitation readiness
              </button>
              {readiness && readiness.eventId === event?.id && (
                <div role="status">
                  <h3>{readiness.title}</h3>
                  <p>
                    {readiness.eligible} reviewed requests with verified numbers.{' '}
                    {readiness.configured
                      ? 'The business connection is configured.'
                      : 'Business setup is still needed; sending is disabled.'}
                  </p>
                  {readiness.entries.length ? (
                    <ul>
                      {readiness.entries.map((r, index) => (
                        <li key={index}>
                          {r.nickname} · {r.maskedPhone} · {r.label}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No requests yet.</p>
                  )}
                </div>
              )}
            </section>
            {host.invites
              .filter((i) =>
                `${i.nickname || ''} ${i.city} ${i.phone}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map((i) => {
                const delivery = host.deliveries?.find(
                  (d) => d.user_id === i.user_id && d.event_id === event?.id,
                );
                return (
                  <article className="host-inbox-card" key={i.user_id}>
                    <div className="section-head">
                      <h3>{i.nickname || 'A new person at the table'}</h3>
                      <span className="status-badge">{i.status}</span>
                    </div>
                    <dl>
                      <dt>City</dt>
                      <dd>{i.city}</dd>
                      <dt>WhatsApp</dt>
                      <dd>{i.phone}</dd>
                      <dt>Number check</dt>
                      <dd>{i.phone_verified_at ? 'Verified' : 'Not verified'}</dd>
                      <dt>Requested</dt>
                      <dd>
                        {new Date(i.created).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}{' '}
                        IST
                      </dd>
                      <dt>Food edition</dt>
                      <dd>{i.food_theme === 'menu' ? 'Whole menu' : 'Momo'}</dd>
                      <dt>Postcard</dt>
                      <dd>{i.letter_style || 'notebook'}</dd>
                      <dt>Delivery</dt>
                      <dd>
                        {delivery?.status || 'Not sent'}
                        {delivery?.error && ' · ' + delivery.error}
                      </dd>
                    </dl>
                    <div className="actions">
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await api('requestStatus', { userId: i.user_id, status: 'reviewed' });
                            await loadHost();
                          })
                        }
                      >
                        Mark reviewed
                      </button>
                      <button
                        className="button"
                        disabled={busy || !event}
                        onClick={() =>
                          run(async () => {
                            await downloadInvitation(
                              i.food_theme === 'menu' ? 'menu' : 'momo',
                              event,
                              i.letter_style || 'notebook',
                            );
                          })
                        }
                      >
                        <Download size={16} />
                        Their postcard
                      </button>
                      <button
                        className="button"
                        disabled={busy || !event}
                        onClick={() =>
                          run(async () => {
                            await navigator.clipboard.writeText(draft(i));
                            notify(
                              'Invitation copied. Review it before sending. No message was sent by the site.',
                            );
                          })
                        }
                      >
                        Copy invitation
                      </button>
                      <button
                        className="button blue"
                        disabled={
                          busy ||
                          !event ||
                          !host.whatsapp?.configured ||
                          !i.phone_verified_at ||
                          !['reviewed', 'confirmed', 'invited'].includes(i.status) ||
                          !!delivery
                        }
                        onClick={() =>
                          run(async () => {
                            if (!event) throw Error('Choose a published plan first.');
                            await api('sendWhatsApp', { userId: i.user_id, eventId: event.id });
                            await loadHost();
                            notify(
                              'Meta accepted the invitation. This does not yet mean it was delivered.',
                            );
                          })
                        }
                      >
                        <MessageCircle size={16} />
                        Send via WhatsApp
                      </button>
                      <select
                        aria-label="Set request status"
                        value={i.status}
                        onChange={(e) =>
                          run(async () => {
                            await api('requestStatus', {
                              userId: i.user_id,
                              status: e.target.value,
                            });
                            await loadHost();
                          })
                        }
                        disabled={busy}
                      >
                        <option value="requested">Requested</option>
                        <option value="reviewed">Reviewed</option>
                        <option value="invited" disabled>
                          Invited
                        </option>
                        <option value="confirmed">Confirmed with person</option>
                        <option value="declined">Declined</option>
                      </select>
                    </div>
                  </article>
                );
              })}
            {!host.invites.length && (
              <p>No requests yet. They’ll appear here after someone saves the invite form.</p>
            )}
          </details>
          {data.wishes?.filter((w) => w.status === 'ready').length > 0 && (
            <section className="connection-state">
              <h2>Gangs that are ready</h2>
              <p>
                These wishes filled up. Turn one into a real plan with a public venue, time and full
                cost.
              </p>
              {data.wishes
                .filter((w) => w.status === 'ready')
                .map((w) => (
                  <div className="manage-row" key={w.id}>
                    <span>
                      <b>{w.title}</b> · {w.whenText} · {w.area} · {w.joined}/{w.spots}
                    </span>
                    <button
                      className="button small"
                      onClick={() => {
                        setPlan(w);
                        setTimeout(
                          () =>
                            document
                              .getElementById('plan-form')
                              ?.scrollIntoView({ behavior: 'smooth' }),
                          50,
                        );
                      }}
                    >
                      Plan it
                    </button>
                  </div>
                ))}
            </section>
          )}
          <div className="host-grid">
            <HostPlanForm
              key={plan?.id || 'blank'}
              plan={plan}
              busy={busy}
              run={run}
              api={api}
              onClear={() => setPlan(null)}
              onPublished={async (id) => {
                await load();
                setPlan(null);
                setSelected(id);
                setReadiness(null);
                notify(
                  'Plan published. Review it in the selected plan and prepare a promotion draft when the pilot is ready.',
                );
              }}
            />
            <form className="form-card" onSubmit={upload}>
              <h2>Keep a memory.</h2>
              {!photos && (
                <p className="hint">
                  Photo uploads are paused until safe image processing is ready.
                </p>
              )}
              <input type="hidden" name="kind" value="gallery" />
              <label>
                Photo
                <input
                  type="file"
                  name="photo"
                  accept="image/jpeg,image/png,image/webp"
                  required
                  disabled={!photos || busy}
                />
              </label>
              <label>
                Caption
                <input name="caption" required minLength={2} maxLength={160} />
              </label>
              <label>
                Category
                <select name="category">
                  <option>Food</option>
                  <option>People</option>
                  <option>Play</option>
                </select>
              </label>
              <label className="check">
                <input name="consent" type="checkbox" value="yes" required />I have rights to this
                photo and permission from everyone identifiable in it.
              </label>
              <p className="hint">
                Images are resized and converted to WebP before storage. PNG, JPEG or WebP, up to 3
                MB.
              </p>
              <button className="button blue" disabled={busy || !photos}>
                Add to the scrapbook
              </button>
            </form>
          </div>
          <section className="connection-state">
            <h2>Postcards</h2>
            <p>
              Each person picked a postcard style (hero, princess or notebook). Download theirs from
              their card above, or a plain one here.
            </p>
            <div className="actions">
              <button
                className="button"
                disabled={!event || busy}
                onClick={() =>
                  run(async () => {
                    await downloadInvitation(theme, event, 'hero');
                  })
                }
              >
                <Download size={17} />
                Hero post
              </button>
              <button
                className="button"
                disabled={!event || busy}
                onClick={() =>
                  run(async () => {
                    await downloadInvitation(theme, event, 'princess');
                  })
                }
              >
                <Download size={17} />
                Princess post
              </button>
              <button
                className="button"
                disabled={!event || busy}
                onClick={() =>
                  run(async () => {
                    await downloadInvitation(theme, event, 'notebook');
                  })
                }
              >
                <Download size={17} />
                Notebook post
              </button>
            </div>
          </section>
          <h2>Reports from the table</h2>
          {!host.reports.length && <p>No reports waiting for review.</p>}
          {host.reports.map((r) => (
            <div className="report-card" key={r.id}>
              <p>{r.body || (r.kind === 'wish' ? 'Wish removed' : 'Message removed')}</p>
              <small>Report: {r.reason}</small>
              <div className="actions">
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(r.kind === 'wish' ? 'removeWish' : 'removeMessage', {
                        id: r.message_id,
                      });
                      await load();
                      await loadHost();
                    })
                  }
                >
                  {r.kind === 'wish' ? 'Remove wish' : 'Remove message'}
                </button>
                <button
                  className="textbutton"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api('resolveReport', { id: r.id });
                      await loadHost();
                    })
                  }
                >
                  Dismiss report
                </button>
              </div>
            </div>
          ))}
          <h2>Published pages in the scrapbook</h2>
          {data.events.map((e) => (
            <div className="manage-row" key={e.id}>
              <span>{e.title}</span>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api('removeEvent', { id: e.id });
                    await load();
                  })
                }
                className="textbutton"
              >
                Remove plan
              </button>
            </div>
          ))}
          {data.gallery.map((p) => (
            <div className="manage-row" key={p.id}>
              <span>{p.caption}</span>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api('removePhoto', { id: p.id });
                    await load();
                  })
                }
                className="textbutton"
              >
                Remove photo
              </button>
            </div>
          ))}
        </>
      )}
    </main>
  );
}

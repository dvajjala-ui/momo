'use client';
/* eslint-disable @next/next/no-location-assign-relative-destination -- Native navigation avoids the verified Vinext Link transition failure after joining a gang. */
import { useEffect, useRef, useState } from 'react';
import { Sparkles, Users, CalendarDays, MapPin, X, Flag } from 'lucide-react';
import Image from 'next/image';
import { FoodIcon, themeKinds, useBrand } from './brand';
import { api, session, Run } from './client';

const IDEAS = [
  'Sunday badminton doubles',
  'Post-garba momo run',
  'Board games + chai',
  'Sunrise trek',
  'Football 5-a-side',
  'Pottery class, finally',
];
export type WishData = {
  id: string;
  title: string;
  whenText: string;
  area: string;
  spots: number;
  joined: number;
  status: string;
  eventId?: string;
  mine?: boolean;
  joinedByMe?: boolean;
  by?: { avatar: number; nickname: string } | null;
  gang?: { avatar: number; nickname: string }[];
};
export function Avatar({
  i = 0,
  photo,
  large = false,
}: {
  i?: number;
  photo?: string | null;
  large?: boolean;
}) {
  const { theme } = useBrand();
  const kinds = themeKinds(theme);
  return (
    <span className={'avatar ' + (large ? 'large' : '')}>
      {photo ? (
        <Image unoptimized width={96} height={96} src={`/api/media/${photo}`} alt="" />
      ) : (
        <FoodIcon kind={kinds[Math.abs(i) % kinds.length]} />
      )}
    </span>
  );
}

export default function Wishes({
  wishes,
  me,
  busy,
  run,
  reload,
  signIn,
}: {
  wishes: WishData[];
  me: {
    signedIn?: boolean;
    profile?: { age?: number | null; gender?: string | null } | null;
    gangs?: { room: string }[];
    admin?: boolean;
  } | null;
  busy: boolean;
  run: Run;
  reload: () => Promise<void>;
  signIn: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [reporting, setReporting] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const titleInput = useRef<HTMLInputElement | null>(null);
  const atGroupLimit = (me?.gangs?.length || 0) >= 3;
  const canWish = !!me?.signedIn && Number.isInteger(me.profile?.age) && !!me.profile?.gender;
  useEffect(() => {
    if (open && canWish) titleInput.current?.focus();
  }, [open, canWish]);
  function showWish(e: React.MouseEvent<HTMLButtonElement>) {
    opener.current = e.currentTarget;
    setOpen(true);
  }
  function closeWish() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      form = e.currentTarget;
    await run(async () => {
      await api('wish', {
        title: f.get('title'),
        whenText: f.get('whenText'),
        area: f.get('area'),
        spots: Number(f.get('spots')),
      });
      form.reset();
      setTitle('');
      closeWish();
      await reload();
    });
  }
  return (
    <section className="wish-wall" id="wishes">
      <div className="wish-head">
        <div>
          <span className="handwritten">make a wish.</span>
          <h2>
            Want to try something?
            <br />
            <span className="crayon-underline">Your gang is a wish away.</span>
          </h2>
          <p>
            Post the plan you keep postponing. When enough people say “I’m in”, the gang is ready,
            and a host helps you lock in a public place, a time and the full cost.
          </p>
        </div>
        <button
          className="button blue"
          aria-expanded={open}
          aria-controls="wish-form"
          onClick={showWish}
        >
          <Sparkles size={18} />
          Make a wish
        </button>
      </div>
      {atGroupLimit && (
        <p className="group-limit-note">
          You’re in three active groups.{' '}
          <a className="hand-link" href="#your-gangs">
            Manage your gangs
          </a>{' '}
          to make room before joining or starting another.
        </p>
      )}
      {open && (
        <div className="wish-form-card" id="wish-form">
          {atGroupLimit ? (
            <>
              <p>
                Your three active groups are already saved. Leave a gang or remove one of your
                wishes before making another.
              </p>
              <button className="textbutton" onClick={closeWish}>
                Back to the wall
              </button>
            </>
          ) : !canWish ? (
            <>
              {me?.signedIn ? (
                <p>
                  Complete the same social profile used in Adda before starting a wish. Joining
                  someone else’s idea still takes one tap; creating or speaking asks for your
                  nickname, age and self-described gender.{' '}
                  <a className="hand-link" href="/chat#profile">
                    Complete my profile
                  </a>
                </p>
              ) : (
                signIn
              )}
              <button className="textbutton" onClick={closeWish}>
                Not now
              </button>
            </>
          ) : (
            <form onSubmit={submit}>
              <button type="button" className="modal-close" aria-label="Close" onClick={closeWish}>
                <X size={20} />
              </button>
              <label>
                I wish someone would join me for…
                <input
                  ref={titleInput}
                  name="title"
                  required
                  minLength={3}
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Sunday morning badminton"
                />
              </label>
              <div className="idea-chips">
                {IDEAS.map((x) => (
                  <button type="button" key={x} onClick={() => setTitle(x)}>
                    {x}
                  </button>
                ))}
              </div>
              <div className="wish-grid">
                <label>
                  When
                  <input
                    name="whenText"
                    required
                    minLength={2}
                    maxLength={60}
                    placeholder="This Sunday, 7 am"
                  />
                </label>
                <label>
                  Area
                  <input
                    name="area"
                    required
                    minLength={2}
                    maxLength={60}
                    defaultValue="Ahmedabad · "
                  />
                </label>
                <label>
                  Gang size
                  <select name="spots" defaultValue="4">
                    {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                      <option key={n} value={n}>
                        {n} people
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="hint">
                Only nicknames are shown. Meet only at the public place a host confirms, never at
                someone’s home.
              </p>
              <button className="button blue" disabled={busy}>
                <Sparkles size={17} />
                {busy ? 'Wishing…' : 'Blow the candles'}
              </button>
            </form>
          )}
        </div>
      )}
      <div className="wish-list">
        {wishes.map((w) => {
          const left = Math.max(0, w.spots - w.joined);
          const ready = left === 0 || w.status === 'planned';
          const planned = w.status === 'planned';
          return (
            <article key={w.id} className={'wish-card ' + (ready ? 'ready' : '')}>
              <div className="wish-top">
                {w.by ? (
                  <span className="wish-by">
                    <Avatar i={w.by.avatar} />
                    {w.by.nickname} wished
                  </span>
                ) : (
                  <span className="wish-by">someone wished</span>
                )}
                {planned ? (
                  <span className="badge ready">planned ✳</span>
                ) : ready ? (
                  <span className="badge ready">gang ready ✳</span>
                ) : (
                  <span className="badge">{left} more needed</span>
                )}
              </div>
              <h3>{w.title}</h3>
              <div className="event-meta">
                <span>
                  <CalendarDays size={16} />
                  {w.whenText}
                </span>
                <span>
                  <MapPin size={16} />
                  {w.area}
                </span>
                <span>
                  <Users size={16} />
                  {w.joined}/{w.spots} in
                </span>
              </div>
              <div className="meter" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (w.joined / w.spots) * 100)}%` }} />
              </div>
              {!!w.gang?.length && (
                <div className="gang-row">
                  {w.gang.slice(0, 8).map((g, i) => (
                    <span key={i} title={g.nickname}>
                      <Avatar i={g.avatar} />
                    </span>
                  ))}
                </div>
              )}
              {planned ? (
                <p className="hint">
                  It’s happening. The host set a public venue, time and full cost.{' '}
                  <a className="hand-link" href={'/join?event=' + w.eventId}>
                    see the plan
                  </a>
                </p>
              ) : (
                ready && (
                  <p className="hint">
                    The gang’s ready. A host will share a public venue, time and full cost before
                    anyone meets.
                  </p>
                )
              )}
              <div className="wish-actions">
                {(w.mine || w.joinedByMe) && (
                  <a className="button small" href={'/chat?room=w_' + w.id}>
                    Gang chat
                  </a>
                )}
                {w.mine ? (
                  <button
                    className="textbutton"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('removeWish', { id: w.id });
                        await reload();
                      })
                    }
                  >
                    Remove my wish
                  </button>
                ) : w.joinedByMe ? (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('leaveWish', { id: w.id });
                        await reload();
                      })
                    }
                  >
                    I’m in ✓ · leave
                  </button>
                ) : (
                  <button
                    className="button blue"
                    disabled={busy || ready || atGroupLimit}
                    onClick={() =>
                      run(async () => {
                        if (!me?.signedIn) await session('start');
                        await api('joinWish', { id: w.id });
                        location.assign('/chat?room=w_' + w.id);
                      })
                    }
                  >
                    {ready ? 'Gang full' : atGroupLimit ? '3 groups joined' : 'Join in one tap'}
                  </button>
                )}
                {me?.admin && !w.mine && (
                  <button
                    className="textbutton"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('removeWish', { id: w.id });
                        await reload();
                      })
                    }
                  >
                    Remove (host)
                  </button>
                )}
                {me?.signedIn && !w.mine && (
                  <button
                    className="icon-button"
                    aria-label={'Report wish: ' + w.title}
                    aria-expanded={reporting === w.id}
                    onClick={() => setReporting(reporting === w.id ? '' : w.id)}
                  >
                    <Flag size={15} />
                  </button>
                )}
              </div>
              {reporting === w.id && (
                <form
                  className="wish-report"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    run(async () => {
                      await api('reportWish', { id: w.id, reason: f.get('reason') });
                      setReporting('');
                    });
                  }}
                >
                  <label>
                    What’s wrong with this wish?
                    <textarea name="reason" required minLength={3} maxLength={300} />
                  </label>
                  <button className="button small" disabled={busy}>
                    Send to the hosts
                  </button>
                </form>
              )}
            </article>
          );
        })}
        {!wishes.length && (
          <article className="wish-card example">
            <div className="wish-top">
              <span className="wish-by">
                <Avatar i={1} />
                an example wish
              </span>
              <span className="badge">3 more needed</span>
            </div>
            <h3>Sunday morning badminton, then poha</h3>
            <div className="event-meta">
              <span>
                <CalendarDays size={16} />
                Sunday, 7 am
              </span>
              <span>
                <MapPin size={16} />
                Ahmedabad · a public court
              </span>
              <span>
                <Users size={16} />
                1/4 in
              </span>
            </div>
            <div className="meter">
              <i style={{ width: '25%' }} />
            </div>
            <p className="hint">This is just an example. The wall is empty. Be the first wish.</p>
            <button className="button blue" onClick={showWish}>
              <Sparkles size={17} />
              Make the first wish
            </button>
          </article>
        )}
      </div>
    </section>
  );
}

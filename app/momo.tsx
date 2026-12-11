'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, FormEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  X,
  ShieldCheck,
  MessageCircle,
  Send,
  Flag,
  Home,
  Armchair,
  LogOut,
  KeyRound,
} from 'lucide-react';
import PlayfulHome from './home-playful';
import {
  useBrand,
  themeNames,
  themeKinds,
  themePhoto,
  ThemeSwitch,
  wordmark,
  FoodIcon,
} from './brand';
import HostDesk from './host-desk';
import { Avatar } from './wishes';
import { LETTER_STYLES, type LetterStyle } from './invitation';
import { api, session } from './client';
import PhoneVerification from './phone-verification';
import EmailSignup, { EmailLink } from './email-invitations';
import { useChat } from './use-chat';
import DirectMessages from './direct-messages';
import TrustMarks from './trust-marks';
import JoinPlan from './join-plan';
import YourGangs from './your-gangs';
import ConversationStarters from './conversation-starters';
import { useCurrentTime } from './use-current-time';
import { usePublishedPlan } from './use-published-plan';
import type { CommunityData, HostState, MemberState } from './community-types';
import type { ChatMessage } from '../lib/chat-poll';
type View = 'home' | 'join' | 'chat' | 'host';
type HostNotices = {
  status: string;
  messages: { id: string; body: string; created: number; read_at?: number | null }[];
  capacity: number;
};

const rooms = [
  ['weekend', 'The weekend table'],
  ['food', 'Food & tiny obsessions'],
  ['games', 'Just one more game'],
];
const RULES = [
  [
    'Here to socialise',
    'Momo is for meeting over food, games and conversation. Being friendly doesn’t mean anyone owes you attention, photos or contact details.',
  ],
  [
    'Kind is the minimum',
    'No harassment, hate, threats, spam or unwanted advances. Respect a no, a quiet moment, and someone leaving early.',
  ],
  [
    'Private means private',
    'Don’t share someone’s phone number, messages, real name or photo without their permission. Use a nickname, but don’t pretend to be someone else.',
  ],
  [
    'A plan you can see upfront',
    'A host confirms the date, public venue, group plan and full cost before you commit. A wish or an invite request is not a booking. This site doesn’t collect payments.',
  ],
  [
    'Meet in public places',
    'Use the confirmed venue, never someone’s home. Arrange your own travel and tell someone you trust where you’ll be. Tell the venue about allergies directly.',
  ],
  [
    'If something feels wrong',
    'Use the flag next to a chat message to report it, or hide that member’s messages. Hosts review reports. This is not an emergency service.',
  ],
];
const EMPTY_DATA: CommunityData = { events: [], gallery: [], wishes: [] };
const letterStyle = (value: unknown): value is LetterStyle =>
  LETTER_STYLES.some((style) => style.id === value);
async function fetchJson<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw Error(data.error || 'Please try again.');
  return data;
}
function subscribeLocation(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
function useSearchParam(name: string) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => location.search,
    () => '',
  );
  return new URLSearchParams(search).get(name);
}

export default function Momo({ view = 'home' }: { view?: View }) {
  const { theme } = useBrand();
  const names = themeNames(theme),
    foodPhoto = themePhoto(theme);
  const queryRoom = useSearchParam('room'),
    eventParam = useSearchParam('event') || '';
  const roomFromUrl =
    queryRoom && /^(weekend|food|games|w_[0-9a-f-]{36})$/.test(queryRoom) ? queryRoom : 'weekend';
  const [data, setData] = useState<CommunityData>(EMPTY_DATA),
    [me, setMe] = useState<MemberState | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [roomChoice, setRoom] = useState<string | null>(null),
    [privateNotes, setPrivateNotes] = useState(false),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [avatar, setAvatar] = useState(0),
    [host, setHost] = useState<HostState | null>(null),
    [report, setReport] = useState<ChatMessage | null>(null),
    [deleteConfirm, setDeleteConfirm] = useState(false),
    [letter, setLetter] = useState<LetterStyle>('hero'),
    [verificationVersion, setVerificationVersion] = useState(0);
  const desiredRoom = roomChoice || roomFromUrl;
  const room =
    desiredRoom.startsWith('w_') &&
    me?.signedIn &&
    !me.admin &&
    !me.gangs.some((g) => g.room === desiredRoom)
      ? 'weekend'
      : desiredRoom;
  const text = me?.signedIn ? drafts[room] || '' : '';
  const composerField = useRef<HTMLInputElement>(null);
  function setText(value: string) {
    setDrafts((previous) => ({ ...previous, [room]: value }));
  }
  const now = useCurrentTime();
  const [plansState, setPlansState] = useState<'loading' | 'ready' | 'error'>('loading');
  const targetPlanId = eventParam || me?.emailInvite?.eventId || null;
  const selectedPlan = usePublishedPlan(targetPlanId, view === 'join');
  const selectedPlanExpired =
    !!selectedPlan.event &&
    (!Number.isFinite(Date.parse(selectedPlan.event.date)) ||
      Date.parse(selectedPlan.event.date) <= now);
  const planRequestsOpen =
    selectedPlan.state === 'ready' &&
    (!targetPlanId || (!!selectedPlan.event && !selectedPlanExpired));
  const [hostNotes, setHostNotes] = useState<HostNotices | null>(null);
  const hasChatProfile =
    !!me?.signedIn && !!me.profile && Number.isInteger(me.profile.age) && !!me.profile.gender;
  const chat = useChat(room, view === 'chat' && !!me?.signedIn && !privateNotes, setError);
  const applyMember = useCallback(
    (member: MemberState) => {
      setMe(member);
      if (member.signedIn && member.profile) setAvatar(member.profile.avatar);
      const style =
        member.signedIn && (member.emailInvite?.letterStyle || member.invite?.letterStyle);
      if (letterStyle(style)) setLetter(style);
    },
    [setLetter],
  );
  const refreshMe = useCallback(async () => {
    const response = await fetch('/api/community?view=me');
    const member = (await response.json().catch(() => ({}))) as MemberState & { error?: string };
    if (response.status === 401) {
      setMe({ signedIn: false, auth: 'device' });
      setDrafts({});
      setHostNotes(null);
      return;
    }
    if (!response.ok) throw Error(member.error || 'Please try again.');
    applyMember(member);
  }, [applyMember]);
  const load = useCallback(async () => {
    try {
      setData(await fetchJson<CommunityData>('/api/community'));
      setPlansState('ready');
    } catch (error) {
      setPlansState('error');
      throw error;
    }
  }, []);
  const refreshCommunity = useCallback(async () => {
    await Promise.all([load(), refreshMe()]);
  }, [load, refreshMe]);
  const loadHost = useCallback(
    async () => setHost(await fetchJson<HostState>('/api/community?view=host')),
    [],
  );
  const refreshNotices = useCallback(async () => {
    setHostNotes(await fetchJson<HostNotices>('/api/community?view=notices'));
  }, []);
  useEffect(() => {
    let live = true;
    fetchJson<CommunityData>('/api/community')
      .then((value) => {
        if (live) {
          setData(value);
          setPlansState('ready');
        }
      })
      .catch((e) => {
        if (live) {
          setPlansState('error');
          setError(e instanceof Error ? e.message : 'Please try again.');
        }
      });
    fetchJson<MemberState>('/api/community?view=me')
      .then((value) => {
        if (live) applyMember(value);
      })
      .catch(() => {
        if (live) setMe({ signedIn: false, auth: 'device' });
      });
    if (view === 'host')
      fetchJson<HostState>('/api/community?view=host')
        .then((value) => {
          if (live) setHost(value);
        })
        .catch((e) => {
          if (live)
            setHost({
              error: e instanceof Error ? e.message : 'Please try again.',
              deliveries: [],
              invites: [],
              reports: [],
            });
        });
    return () => {
      live = false;
    };
  }, [view, applyMember]);
  useEffect(() => {
    if (me && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [me, plansState]);
  useEffect(() => {
    if (!me?.signedIn) return;
    let live = true;
    fetchJson<HostNotices>('/api/community?view=notices')
      .then((value) => {
        if (live) setHostNotes(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [me?.signedIn]);
  useEffect(() => {
    if (!report && !deleteConfirm) return;
    const previous = document.activeElement as HTMLElement;
    const dialog = document.querySelector<HTMLElement>('.overlay[role="dialog"]');
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
        ) || [],
      ).filter((e) => e.getClientRects().length > 0);
    (dialog?.querySelector<HTMLElement>('textarea') || focusables()[0])?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setReport(null);
        setDeleteConfirm(false);
      }
      if (e.key === 'Tab') {
        const items = focusables(),
          first = items[0],
          last = items[items.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first || !dialog?.contains(document.activeElement))
        ) {
          e.preventDefault();
          last?.focus();
        } else if (
          !e.shiftKey &&
          (document.activeElement === last || !dialog?.contains(document.activeElement))
        ) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', handler);
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = old;
      previous?.focus();
    };
  }, [report, deleteConfirm]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function submitInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      await api('invite', {
        phone: f.get('phone'),
        city: f.get('city'),
        letterStyle: f.get('letterStyle'),
        consent: f.get('consent') === 'on',
        eventId: targetPlanId,
        foodTheme: theme,
      });
      setVerificationVersion((v) => v + 1);
      setNotice(
        'You’re on the list. The host sees your note and shares the full plan before anything is confirmed.',
      );
      await refreshMe();
    });
  }
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    await run(async () => {
      await fetchJson<{ ok?: boolean }>('/api/upload', {
        method: 'POST',
        body: new FormData(form),
      });
      setNotice('Photo saved.');
      form.reset();
      await load();
      await refreshMe();
    });
  }
  async function uploadProfilePhoto(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    await run(async () => {
      await fetchJson<{ ok?: boolean }>('/api/upload', {
        method: 'POST',
        body: new FormData(form),
      });
      form.reset();
      await refreshMe();
      setNotice('Photo saved.');
    });
  }
  const signIn = !me ? (
    <p className="hint">Opening…</p>
  ) : (
    <div className="signin">
      <Armchair size={26} />
      <h3>Pull up a chair.</h3>
      <p>
        Your seat is saved on this device without a password. Add a nickname, age and self-described
        gender only before your first chat message or wish. Contact details stay out of profiles and
        chat.
      </p>
      <button
        className="button blue"
        disabled={busy}
        onClick={() =>
          run(async () => {
            await session('start');
            await refreshMe();
            setNotice('Your chair is ready.');
          })
        }
      >
        Pull up a chair
      </button>
    </div>
  );
  const previewBanner = me?.storage === 'preview' && (
    <div className="preview-banner" role="status">
      Preview mode: this deployment uses temporary storage. Wishes, chats and invite requests may
      reset until the database is connected.
    </div>
  );
  const profileForm = me?.signedIn && (
    <form
      className="profile-form"
      id="profile"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(async () => {
          await api('profile', {
            nickname: f.get('nickname'),
            age: Number(f.get('age')),
            gender: f.get('gender'),
            avatar,
            rules: f.get('rules') === 'on',
          });
          await refreshMe();
          setNotice('Saved. Your chat profile is ready.');
        });
      }}
    >
      <div className="profile-basics">
        <label>
          Nickname
          <input
            name="nickname"
            required
            minLength={2}
            maxLength={30}
            defaultValue={me.profile?.nickname || ''}
            placeholder="e.g. Saturday Club"
          />
        </label>
        <label>
          Age
          <input
            name="age"
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={120}
            defaultValue={me.profile?.age || ''}
          />
        </label>
        <label>
          Gender
          <input
            name="gender"
            required
            minLength={1}
            maxLength={40}
            defaultValue={me.profile?.gender || ''}
            placeholder="Describe it in your words"
          />
        </label>
      </div>
      <p className="hint">
        No age decides who can join. Age and gender are self-provided and appear beside your
        messages. Momo never presents them as ID-verified.
      </p>
      <span className="label">Your food face</span>
      <div className="avatar-options">
        {names.map((x, i) => (
          <button
            key={x}
            type="button"
            aria-label={x}
            aria-pressed={avatar === i}
            className={avatar === i ? 'chosen' : ''}
            onClick={() => setAvatar(i)}
          >
            <Avatar i={i} />
            <small>{x}</small>
          </button>
        ))}
      </div>
      <label className="check">
        <input name="rules" type="checkbox" required defaultChecked={!!me.profile} />I agree to the{' '}
        <a href="/join#rules">table rules</a> and <a href="/join#privacy">privacy notice</a>.
      </label>
      <button className="button blue" disabled={busy}>
        {me.profile ? 'Update my chat profile' : 'Create my chat profile'}
      </button>
    </form>
  );
  const profilePhoto = me?.signedIn && me.profile && (
    <div className="profile-photo" style={{ marginTop: '1rem' }}>
      <span className="label">Your photo</span>
      {me.photos ? (
        <form
          onSubmit={uploadProfilePhoto}
          style={{ display: 'flex', flexDirection: 'column', gap: '.5rem' }}
        >
          {me.profile.photo && <Avatar i={me.profile.avatar} photo={me.profile.photo} />}
          <input type="hidden" name="kind" value="profile" />
          <label>
            Add a profile photo
            <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required />
          </label>
          <label className="check">
            <input name="consent" type="checkbox" value="yes" required />
            This is me, and signed-in members can see it beside my messages.
          </label>
          <button className="button blue" disabled={busy}>
            Save my photo
          </button>
        </form>
      ) : (
        <p className="hint">Photo uploads are paused for now. Your food face has you covered.</p>
      )}
    </div>
  );

  return (
    <>
      <div inert={!!report || deleteConfirm}>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <header className="topbar">
          <Link prefetch={false} className="logo" href="/" aria-label="Momo home">
            {wordmark()}
            <span>✳</span>
          </Link>
          <nav className="tabs" aria-label="Main">
            <Link
              prefetch={false}
              className={view === 'home' ? 'on' : ''}
              href="/"
              aria-current={view === 'home' ? 'page' : undefined}
            >
              <Home size={19} />
              <span>Ghar</span>
            </Link>
            <Link
              prefetch={false}
              className={view === 'chat' ? 'on' : ''}
              href="/chat"
              aria-current={view === 'chat' ? 'page' : undefined}
            >
              <MessageCircle size={19} />
              <span>Adda</span>
            </Link>
          </nav>
          <div className="topright">
            <a className={'button small ' + (view === 'join' ? '' : 'blue')} href="/join">
              {me?.emailInvite || me?.invite ? 'My spot' : 'Count me in'}
            </a>
          </div>
        </header>
        {me?.signedIn &&
          hostNotes &&
          (() => {
            const unread = hostNotes.messages.filter((m) => !m.read_at);
            if (hostNotes.status !== 'queued' && !unread.length) return null;
            return (
              <aside className="host-note-stack" aria-label="Notes from the host">
                {hostNotes.status === 'queued' && (
                  <div className="host-note">
                    <b>You’re in the waiting queue.</b>
                    <span>
                      The {hostNotes.capacity}-seat pilot is full for now. You can still read the
                      public pages, and the host can open a seat or leave you a note here.
                    </span>
                  </div>
                )}
                {unread.length > 1 && (
                  <button
                    type="button"
                    className="textbutton"
                    style={{ alignSelf: 'flex-start' }}
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('markNotice', { id: 'all' });
                        await refreshNotices();
                      })
                    }
                  >
                    Dismiss all
                  </button>
                )}
                {unread.map((message) => (
                  <div className="host-note" key={message.id}>
                    <b>Note from the host</b>
                    <span>{message.body}</span>
                    <small>
                      {new Date(message.created).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: 'Asia/Kolkata',
                      })}{' '}
                      IST
                    </small>
                    <button
                      type="button"
                      className="textbutton"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api('markNotice', { id: message.id });
                          await refreshNotices();
                        })
                      }
                    >
                      Dismiss
                    </button>
                  </div>
                ))}
              </aside>
            );
          })()}

        {view === 'home' && (
          <PlayfulHome
            data={data}
            me={me}
            busy={busy}
            run={run}
            reload={refreshCommunity}
            signIn={signIn}
            previewBanner={previewBanner}
            plansState={plansState}
          />
        )}

        {view === 'chat' && (
          <main id="main-content" tabIndex={-1} className="page adda">
            {previewBanner}
            <div className="page-head">
              <div>
                <span className="handwritten">the adda.</span>
                <h1 className="page-title">
                  Say a little <em>hello.</em>
                </h1>
                <p>
                  Make a plan, find your gang, and talk before you meet. Be kind, be curious, be
                  yourself.
                </p>
              </div>
              <ThemeSwitch />
            </div>
            {me?.signedIn && (
              <details className="gangs-drawer">
                <summary>Your gangs · {me.gangs.length}/3</summary>
                <YourGangs gangs={me.gangs} busy={busy} run={run} reload={refreshCommunity} />
              </details>
            )}
            <div className="room-pills" role="group" aria-label="Conversation type">
              <button
                type="button"
                aria-pressed={!privateNotes}
                className={!privateNotes ? 'on' : ''}
                onClick={() => setPrivateNotes(false)}
              >
                At the tables
              </button>
              <button
                type="button"
                aria-pressed={privateNotes}
                className={privateNotes ? 'on' : ''}
                onClick={() => setPrivateNotes(true)}
              >
                Private notes
              </button>
            </div>
            {!privateNotes && (
              <>
                <div className="room-pills" role="group" aria-label="Chat rooms">
                  {rooms.map(([id, name]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={room === id}
                      onClick={() => setRoom(id)}
                      className={room === id ? 'on' : ''}
                    >
                      {name}
                    </button>
                  ))}
                  {me?.gangs?.map((g) => (
                    <button
                      key={g.room}
                      type="button"
                      aria-pressed={room === g.room}
                      onClick={() => setRoom(g.room)}
                      className={'gang-pill ' + (room === g.room ? 'on' : '')}
                    >
                      ✳ {g.title}
                    </button>
                  ))}
                </div>
                {me?.signedIn && !me?.gangs?.length && (
                  <p className="hint">
                    Join a wish on the{' '}
                    <Link prefetch={false} className="hand-link" href="/#wishes">
                      wish wall
                    </Link>{' '}
                    and its gang gets a private room here.
                  </p>
                )}
                <section className="chat-box">
                  <div className="chat-heading">
                    <h2>
                      {rooms.find((x) => x[0] === room)?.[1] ||
                        me?.gangs?.find((g) => g.room === room)?.title ||
                        'Gang room'}
                    </h2>
                    {room.startsWith('w_') && (
                      <span className="pill">only this gang can see this</span>
                    )}
                    <span className="pill">
                      <a href="/join#rules">table rules</a>
                    </span>
                  </div>
                  {!me?.signedIn ? (
                    <div className="chat-gate">{signIn}</div>
                  ) : (
                    <>
                      <p className="sr-only" role="status" aria-live="polite">
                        {chat.announcement}
                      </p>
                      <div
                        className="messages"
                        role="log"
                        aria-label="Messages at this table"
                        aria-live="off"
                        aria-relevant="additions"
                      >
                        {!chat.loaded ? (
                          <p className="hint">Opening this table…</p>
                        ) : !chat.messages.length ? (
                          <div className="empty-chat">
                            <Avatar i={2} large />
                            <h3>
                              {hasChatProfile
                                ? 'Every good table starts with a hello.'
                                : 'Your seat is ready.'}
                            </h3>
                            <p>
                              {hasChatProfile
                                ? 'No messages here yet. Tell us your go-to comfort food.'
                                : 'You can read this table now. Add a nickname, age and self-described gender only when you want to send your first message.'}
                            </p>
                          </div>
                        ) : null}
                        {chat.messages.map((m) => (
                          <div className={'message ' + (m.mine ? 'mine' : '')} key={m.id}>
                            <Avatar i={m.avatar} photo={m.photo} />
                            <div>
                              <strong>{m.nickname}</strong>
                              {m.age && m.gender && (
                                <span className="profile-meta">
                                  {m.age} · {m.gender} · self-provided
                                </span>
                              )}
                              <TrustMarks state={m} />
                              <time>
                                {new Date(m.created).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </time>
                              <p>{m.body}</p>
                            </div>
                            {!m.mine && (
                              <button
                                className="icon-button"
                                aria-label={'Report message by ' + m.nickname}
                                onClick={() => setReport(m)}
                              >
                                <Flag size={15} />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      <ConversationStarters
                        key={room}
                        busy={busy}
                        hasDraft={!!text.trim()}
                        onChoose={
                          hasChatProfile
                            ? (prompt) => {
                                setText(prompt);
                                composerField.current?.focus();
                              }
                            : undefined
                        }
                      />
                      {hasChatProfile ? (
                        <>
                          <form
                            className="composer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (busy || !text.trim() || !chat.loaded) return;
                              run(async () => {
                                await chat.send(text);
                                setText('');
                              });
                            }}
                          >
                            <input
                              ref={composerField}
                              aria-label="Message"
                              disabled={busy}
                              placeholder="What’s on your mind?"
                              value={text}
                              maxLength={500}
                              onChange={(e) => setText(e.target.value)}
                            />
                            <button
                              className="button blue"
                              aria-label="Send message"
                              disabled={busy || !text.trim() || !chat.loaded}
                            >
                              <Send size={18} />
                            </button>
                          </form>
                          <details className="profile-editor">
                            <summary>Edit my chat profile</summary>
                            {profileForm}
                            {profilePhoto}
                          </details>
                        </>
                      ) : (
                        <div className="composer-setup">
                          <h3>Before your first message.</h3>
                          <p>
                            You don’t have to use your real name. Saving these details creates your
                            chat profile.
                          </p>
                          {profileForm}
                        </div>
                      )}
                    </>
                  )}
                </section>
              </>
            )}
            {privateNotes && <DirectMessages active={!!me?.signedIn} profile={hasChatProfile} />}
          </main>
        )}

        {view === 'join' && (
          <main id="main-content" tabIndex={-1} className="page join">
            {previewBanner}
            <EmailLink refresh={refreshMe} />
            <section className="join-hero">
              <div>
                <span className="handwritten">count me in.</span>
                <h1 className="page-title">
                  Come and <em>be found.</em>
                </h1>
                <p>
                  Leave an email, confirm it, and we’ll send one clear weekend letter after the host
                  reviews your request. Your social profile is a separate step when you speak or
                  create a wish.
                </p>
                <ThemeSwitch />
              </div>
              <div>
                <figure className="photo-card join-photo">
                  <div className="paper-tape" />
                  <Image
                    unoptimized
                    width={1280}
                    height={1376}
                    src={foodPhoto.src}
                    alt={foodPhoto.alt}
                  />
                  <figcaption className="handwritten">
                    {theme === 'momo' ? 'momos first. stories next.' : 'one slice. one table.'}
                  </figcaption>
                </figure>
                <details className="photo-credits">
                  <summary>Photo credits</summary>
                  <small>
                    Photo:{' '}
                    <a href={foodPhoto.page} target="_blank" rel="noreferrer">
                      {foodPhoto.credit}
                    </a>
                    ,{' '}
                    <a href={foodPhoto.licenseUrl} target="_blank" rel="noreferrer">
                      {foodPhoto.license}
                    </a>
                    , via Wikimedia Commons.
                  </small>
                </details>
              </div>
            </section>
            <div className="join-grid">
              <section className="card" id="spot">
                <span className="eyebrow">THE INVITE LIST</span>
                <h2>{me?.emailInvite ? 'Your request, at a glance.' : 'Ask for an invitation.'}</h2>
                {(() => {
                  const targetId = targetPlanId;
                  const event = selectedPlan.event;
                  const expired = selectedPlanExpired;
                  const requestsOpen = planRequestsOpen;
                  return (
                    <>
                      {selectedPlan.state === 'loading' ? (
                        <p role="status">Opening the plan…</p>
                      ) : selectedPlan.state === 'error' ? (
                        <div className="join-plan-unavailable" role="status">
                          <h3>We could not load this plan.</h3>
                          <p>Please retry before sending your request.</p>
                          <button className="button" disabled={busy} onClick={selectedPlan.retry}>
                            Try again
                          </button>
                        </div>
                      ) : event ? (
                        <JoinPlan event={event} expired={expired} />
                      ) : targetId ? (
                        <div className="join-plan-unavailable" role="status">
                          <h3>This plan is no longer available.</h3>
                          <p>
                            The link may be old or the host may have removed the plan. Your existing
                            request stays saved.
                          </p>
                          <Link prefetch={false} className="button" href="/#the-plan">
                            See current plans
                          </Link>
                        </div>
                      ) : null}
                      {!me ? (
                        <p className="hint" role="status">
                          Checking your saved request…
                        </p>
                      ) : (
                        <EmailSignup
                          me={me}
                          busy={busy}
                          run={run}
                          refresh={refreshMe}
                          notify={setNotice}
                          letter={letter}
                          setLetter={setLetter}
                          eventId={targetId}
                          eventTitle={event?.title}
                          requestsOpen={requestsOpen}
                        />
                      )}
                    </>
                  );
                })()}

                <details className="future-channel">
                  <summary>WhatsApp · for later</summary>
                  <p>
                    Email letters are our first channel. WhatsApp is kept for a future release;
                    automated sending is disabled until the business sender and verification are
                    ready.
                  </p>
                  {me?.signedIn && (
                    <form onSubmit={submitInvite}>
                      <label>
                        WhatsApp number
                        <input
                          name="phone"
                          type="tel"
                          autoComplete="tel"
                          placeholder="+91 98765 43210"
                          required
                          maxLength={20}
                        />
                      </label>
                      <label>
                        Your city
                        <input
                          name="city"
                          placeholder="Where should we meet?"
                          required
                          minLength={2}
                          maxLength={60}
                          defaultValue={me?.invite?.city || 'Ahmedabad'}
                        />
                      </label>
                      <fieldset className="letter-choice">
                        <legend>Which postcard should your invite look like?</legend>
                        {LETTER_STYLES.map((s) => (
                          <label key={s.id} className={'letter-radio ls-' + s.id}>
                            <input
                              type="radio"
                              name="letterStyle"
                              value={s.id}
                              checked={letter === s.id}
                              onChange={() => setLetter(s.id)}
                            />
                            <b>{s.name}</b>
                            <small>{s.note}</small>
                          </label>
                        ))}
                      </fieldset>
                      <label className="check">
                        <input type="checkbox" name="consent" required />I agree to receive Momo
                        weekend invites on WhatsApp and have read the{' '}
                        <a href="#privacy">privacy notice</a>. I can opt out anytime.
                      </label>
                      <button className="button blue full" disabled={busy || !planRequestsOpen}>
                        {busy ? 'Saving…' : me?.invite ? 'Update my spot' : 'Save my spot'}
                      </button>
                      <p className="hint">
                        Saving your spot doesn’t send a message or book anything. A host reviews it
                        first.
                      </p>
                    </form>
                  )}
                  {me?.invite && (
                    <div className="request-receipt">
                      <span className="eyebrow">YOUR NOTE REACHED THE HOST</span>
                      <h3>{me.invite.reference}</h3>
                      <dl>
                        <div>
                          <dt>City</dt>
                          <dd>{me.invite.city}</dd>
                        </div>
                        <div>
                          <dt>Number</dt>
                          <dd>{me.invite.maskedPhone}</dd>
                        </div>
                        <div>
                          <dt>Plan</dt>
                          <dd>{me.invite.eventTitle || 'First meetup interest list'}</dd>
                        </div>
                        <div>
                          <dt>Postcard</dt>
                          <dd>
                            {LETTER_STYLES.find((s) => s.id === me.invite?.letterStyle)?.name}
                          </dd>
                        </div>
                        <div>
                          <dt>Status</dt>
                          <dd>{me.invite.status}</dd>
                        </div>
                        <div>
                          <dt>WhatsApp</dt>
                          <dd>{me.invite.deliveryStatus || 'Not sent'}</dd>
                        </div>
                      </dl>
                      <PhoneVerification
                        key={me.invite.reference + verificationVersion}
                        verified={!!me.invite.phoneVerified}
                        available={!!me.phoneVerificationAvailable}
                        onVerified={refreshMe}
                      />
                      <button
                        className="textbutton"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await api('withdraw');
                            await refreshMe();
                            setNotice(
                              'You’ve left both invitation lists. Your email and phone number were removed.',
                            );
                          })
                        }
                      >
                        Leave both invite lists
                      </button>
                    </div>
                  )}
                </details>
              </section>
            </div>
            <section className="fine-print" id="rules">
              <h2>The table rules</h2>
              <div className="rules">
                {RULES.map(([h, p]) => (
                  <details key={h}>
                    <summary>{h}</summary>
                    <p>{p}</p>
                  </details>
                ))}
              </div>
            </section>
            <section className="fine-print" id="privacy">
              <h2>Your privacy, in plain words</h2>
              <details open>
                <summary>What we save, and why</summary>
                <p>
                  Your seat is a random code saved in a cookie on this device. Email is optional and
                  only needed for invitation letters. When you first create a wish or try to
                  message, we ask for a nickname, age, self-described gender and food avatar. Those
                  details and your messages are visible to signed-in members. There is no age
                  eligibility rule. Your invitation email (or optional WhatsApp number), city,
                  letter choice, consent version and request time are stored so hosts can arrange
                  invitations. The email provider receives your address and letter when you request
                  confirmation or a host sends an invite. Hosts can connect activity to your
                  account. This is a pseudonymous community, not a promise of complete anonymity.
                </p>
              </details>
              <details>
                <summary>Your contact details stay off the table</summary>
                <p>
                  Your email and number never appear in profiles, wishes or chat. Email ownership
                  must be confirmed before a host can send an invitation. Each letter has a link to
                  leave the email list. Opting in lets hosts send Momo invitations. It doesn’t add
                  you to any WhatsApp group. Automated WhatsApp sending stays off until the business
                  connection and phone verification are set up.
                </p>
              </details>
              <details>
                <summary>Photos & conversations</summary>
                <p>
                  Existing optional profile photos are visible to signed-in members. Hosts publish
                  meetup photos only with permission from people in them. Community and gang chat
                  are visible to their members. Private notes open only after a host confirms shared
                  attendance and both people opt in; you can turn them off or block someone. Chat is
                  not end-to-end encrypted. Hosts see reports, including reported private notes, and
                  can remove messages.
                </p>
              </details>
              <details>
                <summary>Your choices</summary>
                <p>
                  Leave the invite list to remove your email address and phone number. A hashed
                  email-and-plan record remains to prevent repeated invitation sends; provider logs
                  follow the provider’s retention settings. Delete your Momo data to remove your
                  profile, wishes, invite request, messages and reports. Copies already received by
                  other people can’t be recalled. Contact: the.world.is.waiting.for.uu@gmail.com.
                  This preview notice is not a legal certification.
                </p>
              </details>
              {me?.signedIn && (
                <div className="actions">
                  <button
                    className="button"
                    onClick={() =>
                      run(async () => {
                        await api('withdraw');
                        await refreshMe();
                        setNotice('Invitation requests and contact details removed.');
                      })
                    }
                  >
                    Leave invite list
                  </button>
                  <button className="button" onClick={() => setDeleteConfirm(true)}>
                    Delete my Momo data
                  </button>
                  {me.auth === 'device' && (
                    <button
                      className="textbutton"
                      onClick={() =>
                        run(async () => {
                          await session('signout');
                          await refreshMe();
                          setNotice('You left this device’s seat.');
                        })
                      }
                    >
                      <LogOut size={16} />
                      Leave this seat
                    </button>
                  )}
                </div>
              )}
            </section>
          </main>
        )}

        {view === 'host' &&
          (host?.error && me?.admin ? (
            <main id="main-content" tabIndex={-1} className="page">
              <section className="card narrow">
                <ShieldCheck />
                <h1>We couldn’t open the host notebook right now</h1>
                <p>Something hiccuped while loading your notebook. Give it another try.</p>
                <button className="button blue" disabled={busy} onClick={() => run(loadHost)}>
                  <KeyRound size={17} />
                  Try again
                </button>
              </section>
            </main>
          ) : host?.error ? (
            <main id="main-content" tabIndex={-1} className="page">
              <section className="card narrow">
                <ShieldCheck />
                <h1>Host login</h1>
                <p>Open the private host notebook with the site owner credentials.</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    run(async () => {
                      await session('start');
                      await session('host', {
                        username: f.get('username'),
                        passcode: f.get('passcode'),
                      });
                      await refreshMe();
                      await loadHost();
                    });
                  }}
                >
                  <label>
                    Username
                    <input name="username" autoComplete="username" defaultValue="momo" required />
                  </label>
                  <label>
                    Passcode
                    <input
                      name="passcode"
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  </label>
                  <button className="button blue" disabled={busy}>
                    <KeyRound size={17} />
                    Open the host notebook
                  </button>
                </form>
              </section>
            </main>
          ) : (
            <HostDesk
              photos={!!me?.photos}
              data={data}
              host={host}
              busy={busy}
              run={run}
              api={api}
              load={load}
              loadHost={loadHost}
              upload={upload}
              notify={setNotice}
            />
          ))}

        {(error || notice) && (
          <div className={'toast ' + (error ? 'error' : '')} role={error ? 'alert' : 'status'}>
            <span>{error || notice}</span>
            <button
              aria-label="Dismiss notification"
              onClick={() => {
                setError('');
                setNotice('');
              }}
            >
              <X size={18} />
            </button>
          </div>
        )}
        <footer>
          <div className="foot-brand">
            <Link prefetch={false} className="logo" href="/">
              {wordmark()}
              <span>✳</span>
            </Link>
            <p>Made with love, always.</p>
          </div>
          <div className="foot-food" aria-hidden="true">
            {themeKinds(theme).map((k) => (
              <FoodIcon key={k} kind={k} />
            ))}
          </div>
          <div className="footer-links">
            <a href="/join#rules">Table rules</a>
            <a href="/join#privacy">Privacy</a>
            <a href="/sidekicks">Sidekicks</a>
            <a href="mailto:the.world.is.waiting.for.uu@gmail.com">Say hi</a>
          </div>
          <small>Make a wish. We’ll get your gang ready.</small>
        </footer>
      </div>
      {report && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Report a message">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              run(async () => {
                await api('report', { messageId: report.id, reason: f.get('reason') });
                setReport(null);
                setNotice('Report saved for the hosts to review.');
              });
            }}
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close report"
              onClick={() => setReport(null)}
            >
              <X />
            </button>
            <h2>Keep the table kind.</h2>
            <label>
              What happened?
              <textarea name="reason" required minLength={3} maxLength={300} />
            </label>
            <button className="button blue" disabled={busy}>
              Send report
            </button>
            <button
              type="button"
              className="textbutton"
              onClick={() =>
                run(async () => {
                  await api('block', { messageId: report.id });
                  setReport(null);
                  await chat.reload();
                  setNotice('This member’s messages are now hidden from you.');
                })
              }
            >
              Hide this member’s messages
            </button>
          </form>
        </div>
      )}
      {deleteConfirm && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Delete Momo data">
          <div className="modal">
            <h2>Leave no crumbs?</h2>
            <p>This permanently deletes your Momo profile, wishes, messages and invite request.</p>
            <div className="actions">
              <button className="button" onClick={() => setDeleteConfirm(false)}>
                Keep my data
              </button>
              <button
                className="button blue"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api('deleteAccount');
                    if (me?.auth === 'device') await session('signout').catch(() => {});
                    await refreshMe();
                    await load();
                    setDeleteConfirm(false);
                    setNotice('Your Momo data has been deleted.');
                  })
                }
              >
                Delete my data
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

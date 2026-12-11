'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { HeartHandshake, X } from 'lucide-react';
import { api, session } from './client';
import { ThemeSwitch, wordmark } from './brand';

export default function Sidekicks() {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      data = new FormData(form);
    setBusy(true);
    setError('');
    try {
      await session('start');
      await api('sidekickApply', {
        email: data.get('email'),
        city: data.get('city'),
        helpWith: data.get('helpWith'),
        about: data.get('about'),
      });
      setNotice(
        'Your note is in the host notebook. If there is a useful fit, the host will contact you to meet in person.',
      );
      form.reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your note.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="topbar sidekick-topbar">
        <Link prefetch={false} className="logo" href="/">
          {wordmark()}
          <span>✳</span>
        </Link>
        <ThemeSwitch />
        <Link prefetch={false} className="button small" href="/">
          Back home
        </Link>
      </header>
      <main id="main-content" className="page sidekicks-page">
        <section className="sidekick-intro">
          <span className="eyebrow">SIDEKICKS, SUPPORTS, IDEA PEOPLE</span>
          <HeartHandshake size={42} />
          <h1 className="page-title">
            Help a good plan
            <br />
            <em>leave the group chat.</em>
          </h1>
          <p>
            This is for people who enjoy finding venues, thinking through little details, welcoming
            someone new, or helping a meetup run calmly. It is a support circle, not a special
            membership tier.
          </p>
          <ul>
            <li>No badge, power or guaranteed place at an event.</li>
            <li>No access to member contact details or private moderation tools.</li>
            <li>The host meets applicants in person before asking for help.</li>
          </ul>
        </section>
        <form className="card sidekick-form" onSubmit={submit}>
          <span className="handwritten">leave the host a note.</span>
          <h2>What would you enjoy helping with?</h2>
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
          <label>
            City
            <input name="city" defaultValue="Ahmedabad" required minLength={2} maxLength={60} />
          </label>
          <label>
            I could help with
            <select name="helpWith" required defaultValue="">
              <option value="" disabled>
                Pick one
              </option>
              <option>Venue ideas and local knowledge</option>
              <option>Planning games and activities</option>
              <option>Welcoming people at the table</option>
              <option>Photos, posters or little letters</option>
              <option>Calm logistics and accessibility</option>
              <option>Something else</option>
            </select>
          </label>
          <label>
            A little about you
            <textarea
              name="about"
              required
              minLength={10}
              maxLength={800}
              placeholder="What you enjoy, when you are usually free, and why this sounds fun."
            />
          </label>
          <label className="check">
            <input type="checkbox" required />I understand this is an application to talk with the
            host, not a special role or guaranteed event seat.
          </label>
          <button className="button blue" disabled={busy}>
            {busy ? 'Saving your note…' : 'Send my note'}
          </button>
        </form>
      </main>
      {(notice || error) && (
        <div className={'toast ' + (error ? 'error' : '')} role={error ? 'alert' : 'status'}>
          <span>{error || notice}</span>
          <button
            aria-label="Dismiss"
            onClick={() => {
              setNotice('');
              setError('');
            }}
          >
            <X size={18} />
          </button>
        </div>
      )}
    </>
  );
}

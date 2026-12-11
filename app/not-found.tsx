import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main-content" className="page">
      <section className="card narrow">
        <h1 className="page-title">
          This table&apos;s <em>empty.</em>
        </h1>
        <p className="hint">
          We looked, but there&apos;s nothing at this spot. Let&apos;s get you back to the good
          food.
        </p>
        <Link prefetch={false} className="button blue" href="/">
          Back home
        </Link>
      </section>
    </main>
  );
}

'use client';
import { useEffect } from 'react';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main-content" className="page">
      <section className="card narrow">
        <h1 className="page-title">
          Something spilled <em>at the table.</em>
        </h1>
        <p className="hint">
          A little mess on our end. Give it another go and we&apos;ll pull your chair back up.
        </p>
        <button className="button blue" onClick={() => reset()}>
          Try again
        </button>
      </section>
    </main>
  );
}

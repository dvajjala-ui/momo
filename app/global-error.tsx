'use client';
import { useEffect } from 'react';

export default function GlobalError({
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
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px',
          background: '#fffaf0',
          color: '#2b2b2b',
          fontFamily: 'system-ui, sans-serif',
          textAlign: 'center',
        }}
      >
        <div style={{ maxWidth: '420px' }}>
          <h1 style={{ fontSize: '32px', margin: '0 0 12px' }}>Something spilled at the table.</h1>
          <p style={{ margin: '0 0 24px', lineHeight: 1.5 }}>
            A little mess on our end. Give it another go and we&apos;ll pull your chair back up.
          </p>
          <button
            onClick={() => reset()}
            style={{
              cursor: 'pointer',
              border: '2px solid #2b2b2b',
              borderRadius: '999px',
              padding: '12px 22px',
              background: '#8ecae6',
              color: '#2b2b2b',
              fontWeight: 700,
              fontSize: '16px',
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}

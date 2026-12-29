"use client";

// Only when the outermost layout itself breaks, so it can't rely on our styles or components.
export default function GlobalError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 480, margin: "80px auto", padding: "0 16px", color: "#1f1720" }}>
        <title>Something went wrong</title>
        <h1 style={{ fontSize: 24 }}>Veltriance couldn&apos;t be shown</h1>
        <p>Something went wrong on our side. Please try again.</p>
        <button onClick={() => unstable_retry()} style={{ padding: "10px 16px", borderRadius: 8, border: 0, background: "#4a2545", color: "#fff", fontSize: 14 }}>Try again</button>
        {error.digest && <p style={{ fontSize: 12, marginTop: 24 }}>Reference {error.digest}</p>}
      </body>
    </html>
  );
}

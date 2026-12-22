"use client";

// Last-resort error page: never shows stack traces or internal details.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div style={{ textAlign: "center", padding: 16 }}>
          <h1 style={{ fontSize: 20 }}>Something went wrong</h1>
          <p style={{ color: "#5b6b73" }}>Please try again. If it keeps happening, contact support.</p>
          <button onClick={reset} style={{ marginTop: 12, padding: "8px 16px", borderRadius: 999, border: 0, background: "#309ccc", color: "#fff" }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}

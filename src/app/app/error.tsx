"use client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card mx-auto max-w-lg text-center">
      <p className="font-semibold">That didn’t work</p>
      <p className="mt-2 text-sm text-muted">
        {process.env.NODE_ENV === "development" || !error.digest ? error.message : "Something went wrong. Check the form and try again."}
      </p>
      <button className="btn mt-4" onClick={reset}>Try again</button>
    </div>
  );
}

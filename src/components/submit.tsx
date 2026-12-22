"use client";

import { useFormStatus } from "react-dom";

/** Submit button that shows a pending label while the server action runs. */
export function Submit({ children, pending, className = "btn" }: { children: React.ReactNode; pending?: string; className?: string }) {
  const { pending: busy } = useFormStatus();
  return (
    <button className={className} disabled={busy}>
      {busy ? (pending ?? "Working…") : children}
    </button>
  );
}

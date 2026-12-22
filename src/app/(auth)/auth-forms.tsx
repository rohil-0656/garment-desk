"use client";

import Link from "next/link";
import Script from "next/script";
import { useActionState } from "react";
import { login, requestPasswordReset, resetPassword, signup, verifySecondStep } from "./actions";

/** Cloudflare Turnstile widget; renders nothing until NEXT_PUBLIC_TURNSTILE_SITE_KEY is set. */
function BotCheck({ siteKey, nonce }: { siteKey: string; nonce?: string }) {
  if (!siteKey) return null;
  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" nonce={nonce} />
      <div className="cf-turnstile" data-sitekey={siteKey} />
    </>
  );
}

type BotProps = { siteKey: string; nonce?: string };

function ErrorNote({ text }: { text?: string }) {
  return text ? <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{text}</p> : null;
}

export function LoginForm({ next, canSetUp, canReset, ...bot }: { next?: string; canSetUp: boolean; canReset: boolean } & BotProps) {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="input" id="email" name="email" type="email" autoComplete="username" maxLength={254} required />
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <label className="label" htmlFor="password">Password</label>
          {canReset && <Link href="/forgot" className="text-xs text-link hover:underline">Forgot password?</Link>}
        </div>
        <input className="input" id="password" name="password" type="password" autoComplete="current-password" maxLength={1024} required />
      </div>
      <BotCheck {...bot} />
      <ErrorNote text={state?.error} />
      <button className="btn w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      {canSetUp ? (
        <p className="text-sm text-muted">
          Nothing is set up yet. <Link className="font-semibold text-link underline" href="/signup">Set up your business</Link>
        </p>
      ) : (
        !canReset && <p className="text-xs text-muted">Forgot your password? Ask the owner to reset it in Settings.</p>
      )}
    </form>
  );
}

export function VerifyForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(verifySecondStep, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <div>
        <label className="label" htmlFor="code">6-digit code from your authenticator app</label>
        <input className="input num text-lg tracking-widest" id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={40} autoFocus required />
        <p className="mt-1 text-xs text-muted">Lost your phone? Type one of your recovery codes instead.</p>
      </div>
      <ErrorNote text={state?.error} />
      <button className="btn w-full" disabled={pending}>{pending ? "Checking…" : "Verify and sign in"}</button>
      <p className="text-sm text-muted"><Link className="text-link hover:underline" href="/login">Start again</Link></p>
    </form>
  );
}

export function ForgotForm(bot: BotProps) {
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  if (state?.sent) {
    return (
      <div className="space-y-4">
        <p role="status" className="rounded-lg bg-ok-bg px-3 py-2 text-sm text-ok">If that email has an account, a reset link is on its way. It works for 30 minutes.</p>
        <p className="text-sm text-muted">Nothing arrived? Check spam, or ask the owner to reset your password in Settings.</p>
        <Link className="btn-ghost w-full" href="/login">Back to sign in</Link>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="email">Your sign-in email</label>
        <input className="input" id="email" name="email" type="email" autoComplete="username" maxLength={254} required />
      </div>
      <BotCheck {...bot} />
      <ErrorNote text={state?.error} />
      <button className="btn w-full" disabled={pending}>{pending ? "Sending…" : "Email me a reset link"}</button>
      <p className="text-sm text-muted"><Link className="text-link hover:underline" href="/login">Back to sign in</Link></p>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPassword, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label" htmlFor="password">New password (15 or more characters)</label>
        <input className="input" id="password" name="password" type="password" minLength={15} maxLength={256} autoComplete="new-password" required />
        <p className="mt-1 text-xs text-muted">A short sentence works well. Every device will be signed out.</p>
      </div>
      <ErrorNote text={state?.error} />
      <button className="btn w-full" disabled={pending}>{pending ? "Saving…" : "Set new password"}</button>
    </form>
  );
}

export function SignupForm(bot: BotProps) {
  const [state, action, pending] = useActionState(signup, undefined);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="factory">Business name</label>
          <input className="input" id="factory" name="factory" required maxLength={120} />
        </div>
        <div>
          <label className="label" htmlFor="city">City</label>
          <input className="input" id="city" name="city" maxLength={80} />
        </div>
        <div>
          <label className="label" htmlFor="name">Your name</label>
          <input className="input" id="name" name="name" required maxLength={80} autoComplete="name" />
        </div>
        <div>
          <label className="label" htmlFor="phone">Your WhatsApp number</label>
          <input className="input" id="phone" name="phone" maxLength={20} placeholder="98765 43210" autoComplete="tel" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="input" id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
      </div>
      <div>
        <label className="label" htmlFor="password">Password (15 or more characters; a short sentence works well)</label>
        <input className="input" id="password" name="password" type="password" minLength={15} maxLength={256} required autoComplete="new-password" />
      </div>
      <BotCheck {...bot} />
      <ErrorNote text={state?.error} />
      <button className="btn w-full" disabled={pending}>{pending ? "Setting up…" : "Set up"}</button>
      <p className="text-sm text-muted">
        Already set up? <Link className="font-semibold text-link underline" href="/login">Sign in</Link>
      </p>
    </form>
  );
}

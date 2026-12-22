"use client";

import { useActionState } from "react";
import { Submit } from "@/components/submit";
import { beginTwoStep, cancelTwoStepSetup, confirmTwoStep, disableTwoStep, regenerateRecoveryCodes } from "../security-actions";

type Props =
  | { status: "unavailable" }
  | { status: "off" }
  | { status: "setup"; qr: string; secret: string }
  | { status: "on"; since: string; codesLeft: number };

function Codes({ codes }: { codes: string[] }) {
  return (
    <div className="rounded-2xl border border-warn/40 bg-warn-bg p-5" role="status">
      <p className="text-sm font-semibold">Save these recovery codes now</p>
      <p className="mt-1 text-sm text-muted">Each one signs you in once if you lose your phone. They are shown only this time. Keep them somewhere safe, not on the same phone.</p>
      <ul className="num mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-5">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
    </div>
  );
}

function ErrorNote({ text }: { text?: string }) {
  return text ? <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{text}</p> : null;
}

export function TwoStep(props: Props) {
  const [confirmState, confirm, confirming] = useActionState(confirmTwoStep, undefined);
  const [codesState, regenerate, regenerating] = useActionState(regenerateRecoveryCodes, undefined);
  const [offState, turnOff, turningOff] = useActionState(disableTwoStep, undefined);
  const fresh = confirmState?.codes ?? codesState?.codes;

  if (props.status === "unavailable") {
    return <p className="text-sm text-muted">Two-step sign-in can be switched on once the server has its encryption key (APP_SECRET) set.</p>;
  }

  if (props.status === "off") {
    return (
      <div>
        <p className="text-sm">
          <span className="pill normal-case bg-warn-bg text-warn">Off</span>
          <span className="ml-2 text-muted">Your password is the only thing protecting this account.</span>
        </p>
        <form action={beginTwoStep} className="mt-4"><Submit pending="Preparing…">Set up two-step sign-in</Submit></form>
      </div>
    );
  }

  if (props.status === "setup") {
    return (
      <div className="space-y-5">
        <ol className="space-y-5 text-sm">
          <li>
            <p className="font-medium">1. Scan this with an authenticator app</p>
            <p className="mt-1 text-muted">Google Authenticator, Microsoft Authenticator and Authy all work.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={props.qr} alt="QR code for your authenticator app" width={176} height={176} className="mt-3 rounded-xl border border-line bg-white p-2" />
            <p className="mt-2 text-xs text-muted">Can’t scan? Type this key into the app: <span className="num select-all break-all text-ink">{props.secret}</span></p>
          </li>
          <li>
            <p className="font-medium">2. Enter the 6-digit code the app shows</p>
            <form action={confirm} className="mt-2 flex flex-wrap items-start gap-2">
              <div>
                <label className="sr-only" htmlFor="setup-code">6-digit code</label>
                <input id="setup-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} className="input num w-40 tracking-widest" placeholder="123456" required />
              </div>
              <button className="btn" disabled={confirming}>{confirming ? "Checking…" : "Turn on"}</button>
            </form>
          </li>
        </ol>
        <ErrorNote text={confirmState?.error} />
        <form action={cancelTwoStepSetup}><button className="text-xs font-medium text-muted underline hover:text-ink">Cancel setup</button></form>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm">
        <span className="pill normal-case bg-ok-bg text-ok">On</span>
        <span className="ml-2 text-muted">Since {props.since}. Signing in needs your password and a code from your app.</span>
      </p>
      {fresh && <Codes codes={fresh} />}
      {!fresh && (
        <p className={`text-sm ${props.codesLeft <= 2 ? "text-danger" : "text-muted"}`}>
          <span className="num">{props.codesLeft}</span> recovery {props.codesLeft === 1 ? "code" : "codes"} left.{props.codesLeft <= 2 ? " Make new ones before you run out." : ""}
        </p>
      )}

      <details className="rounded-2xl border border-line p-5">
        <summary className="cursor-pointer text-sm font-medium">Make new recovery codes</summary>
        <form action={regenerate} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor="codes-pass">Your password</label>
            <input id="codes-pass" name="password" type="password" autoComplete="current-password" className="input" required />
          </div>
          <button className="btn-ghost shrink-0" disabled={regenerating}>{regenerating ? "Making…" : "Make new codes"}</button>
        </form>
        <p className="mt-2 text-xs text-muted">Your old codes stop working.</p>
        <div className="mt-2"><ErrorNote text={codesState?.error} /></div>
      </details>

      <details className="rounded-2xl border border-danger/40 p-5">
        <summary className="cursor-pointer text-sm font-medium text-danger">Turn off two-step sign-in</summary>
        <form action={turnOff} className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="off-pass">Your password</label>
            <input id="off-pass" name="password" type="password" autoComplete="current-password" className="input" required />
          </div>
          <div>
            <label className="label" htmlFor="off-code">Code from your app, or a recovery code</label>
            <input id="off-code" name="code" autoComplete="one-time-code" maxLength={40} className="input num" required />
          </div>
          <div className="sm:col-span-2"><button className="btn-danger" disabled={turningOff}>{turningOff ? "Turning off…" : "Turn off"}</button></div>
        </form>
        <div className="mt-2"><ErrorNote text={offState?.error} /></div>
      </details>
    </div>
  );
}

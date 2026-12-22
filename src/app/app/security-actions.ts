"use server";

import { revalidatePath } from "next/cache";
import { actingUser, checkPassword, getSession, revokeOtherSessions } from "@/lib/auth";
import { encryptionReady, open } from "@/lib/crypto";
import { db, logEvent } from "@/lib/db";
import { beginSetup, checkSecondStep, issueRecoveryCodes, mfaEnabled, turnOff } from "@/lib/mfa";
import { rateLimit } from "@/lib/security";
import { newSecret, verifyCode } from "@/lib/totp";

export type TwoStepState = { error?: string; codes?: string[] } | undefined;

const who = (u: { id: string; name: string }) => ({ id: u.id, name: u.name });

/** Step 1 of setup: create a secret (not active yet) so the page can show its QR code. */
export async function beginTwoStep() {
  const user = await actingUser();
  if (!encryptionReady()) throw new Error("Two-step sign-in is not available until APP_SECRET is set on the server.");
  if (mfaEnabled(user)) throw new Error("Two-step sign-in is already on.");
  await beginSetup(user.id, newSecret());
  revalidatePath("/app/settings");
}

export async function cancelTwoStepSetup() {
  const user = await actingUser();
  if (!mfaEnabled(user)) await turnOff(user.id);
  revalidatePath("/app/settings");
}

/** Step 2 of setup: prove the app is showing the right code. Turns two-step on and returns recovery codes once. */
export async function confirmTwoStep(_: TwoStepState, form: FormData): Promise<TwoStepState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const user = session.user;
  const limit = await rateLimit(`2step:setup:${user.id}`, 10, 15 * 60);
  if (!limit.ok) return { error: "Too many attempts. Try again in a few minutes." };
  if (mfaEnabled(user)) return { error: "Two-step sign-in is already on." };
  const secret = open(user.totpSecretEnc);
  if (!secret) return { error: "Start the setup again." };
  const step = verifyCode(secret, String(form.get("code") ?? ""));
  if (step == null) return { error: "That code isn’t right. Check the time on your phone and try the newest code." };
  await db.user.update({ where: { id: user.id }, data: { totpEnabledAt: new Date(), totpLastStep: step } });
  const codes = await issueRecoveryCodes(user.id);
  // Anyone else who was signed in as this user must sign in again, now with a code.
  await revokeOtherSessions(user.id, session.sessionId);
  await logEvent(user.factoryId, who(user), "auth.two_step_on");
  revalidatePath("/app/settings");
  return { codes };
}

/** New recovery codes (the old ones stop working). Needs the password. */
export async function regenerateRecoveryCodes(_: TwoStepState, form: FormData): Promise<TwoStepState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const user = session.user;
  const limit = await rateLimit(`2step:codes:${user.id}`, 5, 15 * 60);
  if (!limit.ok) return { error: "Too many attempts. Try again in a few minutes." };
  if (!mfaEnabled(user)) return { error: "Turn on two-step sign-in first." };
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) return { error: "Password is incorrect." };
  const codes = await issueRecoveryCodes(user.id);
  await logEvent(user.factoryId, who(user), "auth.recovery_codes_new");
  revalidatePath("/app/settings");
  return { codes };
}

/** Turn two-step off: needs the password and a current code (or a recovery code). */
export async function disableTwoStep(_: TwoStepState, form: FormData): Promise<TwoStepState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const user = session.user;
  const limit = await rateLimit(`2step:off:${user.id}`, 5, 15 * 60);
  if (!limit.ok) return { error: "Too many attempts. Try again in a few minutes." };
  if (!mfaEnabled(user)) return { error: "Two-step sign-in is already off." };
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) return { error: "Password is incorrect." };
  if (!(await checkSecondStep(user, String(form.get("code") ?? "").slice(0, 40)))) {
    await logEvent(user.factoryId, who(user), "auth.two_step_off", "wrong code", "fail");
    return { error: "That code isn’t right." };
  }
  await turnOff(user.id);
  await logEvent(user.factoryId, who(user), "auth.two_step_off");
  revalidatePath("/app/settings");
  return undefined;
}

/** Owner: clear a team member's two-step sign-in when they have lost their phone and recovery codes. */
export async function resetMemberTwoStep(id: string) {
  const owner = await actingUser("owner");
  const member = await db.user.findFirst({ where: { id: String(id).slice(0, 40), factoryId: owner.factoryId, NOT: { role: "owner" } } });
  if (!member) throw new Error("Member not found");
  await turnOff(member.id);
  await revokeOtherSessions(member.id);
  await logEvent(owner.factoryId, who(owner), "team.two_step_reset", member.name);
  revalidatePath("/app/settings");
}

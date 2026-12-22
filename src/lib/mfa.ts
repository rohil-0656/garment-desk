import "server-only";
import { cookies } from "next/headers";
import { open, seal } from "./crypto";
import { db } from "./db";
import { randomToken, sha256 } from "./security";
import { newRecoveryCodes, normaliseRecoveryCode, verifyCode } from "./totp";

/** Cookie that carries the "password accepted, code still needed" token between the two sign-in steps. */
export const CHALLENGE_COOKIE = process.env.NODE_ENV === "production" ? "__Host-desk_2step" : "desk_2step";
const CHALLENGE_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 5;

type MfaUser = { id: string; totpSecretEnc: string | null; totpEnabledAt: Date | null; totpLastStep: number | null; recoveryCodes: string | null };

export const mfaEnabled = (u: { totpEnabledAt: Date | null }) => u.totpEnabledAt != null;

export function recoveryCodesLeft(u: { recoveryCodes: string | null }): number {
  try {
    const list = JSON.parse(u.recoveryCodes || "[]");
    return Array.isArray(list) ? list.length : 0;
  } catch {
    return 0;
  }
}

/** Fresh recovery codes: the plain codes are returned once for display; only their hashes are stored. */
export async function issueRecoveryCodes(userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { recoveryCodes: JSON.stringify(codes.map((c) => sha256(normaliseRecoveryCode(c)))) } });
  return codes;
}

/**
 * Checks an authenticator code or a recovery code for a user and consumes it:
 * an authenticator code can't be replayed (time step is recorded), a recovery code works once.
 */
export async function checkSecondStep(user: MfaUser, input: string): Promise<"totp" | "recovery" | null> {
  const secret = open(user.totpSecretEnc);
  const code = input.trim();
  if (secret && /^\d{6}$/.test(code.replace(/\s/g, ""))) {
    const step = verifyCode(secret, code, user.totpLastStep);
    if (step == null) return null;
    // Only one request can claim a given step.
    const claimed = await db.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return claimed.count === 1 ? "totp" : null;
  }
  const hash = sha256(normaliseRecoveryCode(code));
  let list: string[] = [];
  try {
    list = JSON.parse(user.recoveryCodes || "[]");
  } catch {
    list = [];
  }
  if (!Array.isArray(list) || !list.includes(hash)) return null;
  const rest = list.filter((h) => h !== hash);
  // Compare-and-swap on the stored list so the same code can't be spent twice at once.
  const spent = await db.user.updateMany({ where: { id: user.id, recoveryCodes: user.recoveryCodes }, data: { recoveryCodes: JSON.stringify(rest) } });
  return spent.count === 1 ? "recovery" : null;
}

/** Step 1 passed: remember who is signing in until they enter a code. */
export async function startChallenge(userId: string) {
  const token = randomToken(32);
  await db.loginChallenge.deleteMany({ where: { OR: [{ userId }, { expiresAt: { lt: new Date() } }] } });
  await db.loginChallenge.create({ data: { tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + CHALLENGE_SECONDS * 1000) } });
  (await cookies()).set(CHALLENGE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: CHALLENGE_SECONDS,
  });
}

/** The pending challenge for this browser, or null when it is missing, expired or out of attempts. */
export async function currentChallenge() {
  const token = (await cookies()).get(CHALLENGE_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const c = await db.loginChallenge.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!c || c.expiresAt <= new Date() || c.attempts >= MAX_ATTEMPTS) return null;
  return c;
}

/** Counts a wrong code. Returns how many tries are left. */
export async function failChallenge(id: string): Promise<number> {
  const c = await db.loginChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
  return Math.max(0, MAX_ATTEMPTS - c.attempts);
}

export async function endChallenge(id?: string) {
  if (id) await db.loginChallenge.deleteMany({ where: { id } });
  (await cookies()).delete(CHALLENGE_COOKIE);
}

/** Stores a new, not-yet-confirmed secret for the user and returns it for the QR code. */
export async function beginSetup(userId: string, secret: string) {
  await db.user.update({ where: { id: userId }, data: { totpSecretEnc: seal(secret), totpEnabledAt: null, totpLastStep: null } });
}

export async function turnOff(userId: string) {
  await db.user.update({ where: { id: userId }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: null } });
}

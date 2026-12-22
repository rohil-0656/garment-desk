"use server";

import { redirect } from "next/navigation";
import * as z from "zod/v4";
import { checkPassword, endSession, getSession, hashPassword, revokeOtherSessions, signupOpen, startSession } from "@/lib/auth";
import { db, logEvent } from "@/lib/db";
import { emailConfigured, sendEmail, siteUrl } from "@/lib/email";
import { checkSecondStep, currentChallenge, endChallenge, failChallenge, mfaEnabled, startChallenge } from "@/lib/mfa";
import { clearRateLimit, isBreachedPassword, passwordProblem, randomToken, rateLimit, requestMeta, securityLog, sha256, verifyTurnstile } from "@/lib/security";
import { normalisePhone } from "@/lib/whatsapp";

export type FormState = { error?: string; sent?: boolean } | undefined;

const GENERIC_LOGIN_ERROR = "Invalid email or password.";
const RESET_MINUTES = 30;

const LoginSchema = z.object({ email: z.email().max(254), password: z.string().min(1).max(1024) });

const safeNext = (next: string) => (next.startsWith("/app") && !next.startsWith("//") ? next : "/app");

type LoginUser = { id: string; name: string; email: string; factoryId: string };

/** Both sign-in steps passed: start the session, record it, and warn by email if this browser is new. */
async function finishLogin(user: LoginUser, how: string) {
  const { userAgent } = await requestMeta();
  const seenBefore = await db.event.findFirst({ where: { userId: user.id, action: "auth.login", result: "ok", userAgent }, select: { id: true } });
  await startSession(user.id);
  await logEvent(user.factoryId, { id: user.id, name: user.name }, "auth.login", how);
  if (!seenBefore && emailConfigured()) {
    await sendEmail({
      to: user.email,
      subject: "New sign-in to your account",
      lines: [
        `Hello ${user.name},`,
        "Your account was just signed in to from a browser we have not seen before.",
        "If this was you, there is nothing to do. If it was not, change your password now and sign out other devices in Settings.",
      ],
      link: { label: "Open Settings", url: `${siteUrl()}/app/settings#devices` },
    });
  }
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const { ip } = await requestMeta();
  const parsed = LoginSchema.safeParse({ email: String(form.get("email") ?? "").trim().toLowerCase(), password: form.get("password") });
  if (!parsed.success) return { error: GENERIC_LOGIN_ERROR };
  const { email, password } = parsed.data;

  // Rate limit by IP and by account (no permanent lockout: windows expire).
  const [byIp, byAccount] = await Promise.all([rateLimit(`login:ip:${ip}`, 30, 15 * 60), rateLimit(`login:acct:${email}`, 8, 15 * 60)]);
  if (!byIp.ok || !byAccount.ok) {
    await securityLog("login.throttled", email);
    const mins = Math.ceil(Math.max(byIp.retryAfter, byAccount.retryAfter) / 60);
    return { error: `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` };
  }
  if (!(await verifyTurnstile(form.get("cf-turnstile-response") as string | null, ip))) return { error: "Please complete the security check." };

  const user = await db.user.findUnique({ where: { email } });
  const ok = await checkPassword(password, user?.passwordHash); // same timing for unknown emails
  if (!user || !ok) {
    if (user) await logEvent(user.factoryId, { id: user.id, name: user.name }, "auth.login", "wrong password", "fail");
    else await securityLog("auth.login.unknown_email");
    return { error: GENERIC_LOGIN_ERROR };
  }
  await clearRateLimit(`login:acct:${email}`);
  const next = safeNext(String(form.get("next") ?? ""));

  if (mfaEnabled(user)) {
    // Password is right, but no session yet: the second step decides.
    await startChallenge(user.id);
    redirect(`/login/verify?next=${encodeURIComponent(next)}`);
  }
  await finishLogin(user, "password");
  redirect(next);
}

/** Second sign-in step: a 6-digit authenticator code or a one-time recovery code. */
export async function verifySecondStep(_: FormState, form: FormData): Promise<FormState> {
  const challenge = await currentChallenge();
  if (!challenge) {
    await endChallenge();
    redirect("/login?expired=1");
  }
  const user = challenge.user;
  const used = await checkSecondStep(user, String(form.get("code") ?? "").slice(0, 40));
  if (!used) {
    const left = await failChallenge(challenge.id);
    await logEvent(user.factoryId, { id: user.id, name: user.name }, "auth.login", "wrong second-step code", "fail");
    if (left === 0) {
      await endChallenge(challenge.id);
      redirect("/login?expired=1");
    }
    return { error: `That code didn’t work. ${left} ${left === 1 ? "try" : "tries"} left.` };
  }
  await endChallenge(challenge.id);
  await finishLogin(user, used === "recovery" ? "password + recovery code" : "password + authenticator code");
  redirect(safeNext(String(form.get("next") ?? "")));
}

/** Step 1 of "forgot password". Always answers the same way, whether or not the email has an account. */
export async function requestPasswordReset(_: FormState, form: FormData): Promise<FormState> {
  const { ip } = await requestMeta();
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  if (!z.email().safeParse(email).success) return { error: "Enter a valid email address." };
  const [byIp, byAccount] = await Promise.all([rateLimit(`reset:ip:${ip}`, 10, 60 * 60), rateLimit(`reset:acct:${email}`, 3, 60 * 60)]);
  if (!byIp.ok) return { error: "Too many requests from this network. Try again later." };
  if (!(await verifyTurnstile(form.get("cf-turnstile-response") as string | null, ip))) return { error: "Please complete the security check." };

  const user = byAccount.ok && emailConfigured() ? await db.user.findUnique({ where: { email } }) : null;
  if (user) {
    const token = randomToken(32);
    await db.passwordReset.deleteMany({ where: { OR: [{ userId: user.id }, { expiresAt: { lt: new Date() } }] } });
    await db.passwordReset.create({ data: { tokenHash: sha256(token), userId: user.id, ip, expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) } });
    await logEvent(user.factoryId, { id: user.id, name: user.name }, "auth.reset_requested");
    await sendEmail({
      to: user.email,
      subject: "Reset your password",
      lines: [
        `Hello ${user.name},`,
        `Someone asked to reset the password for this account. The link below works once and expires in ${RESET_MINUTES} minutes.`,
        "If you did not ask for this, ignore this email. Your password stays the same.",
      ],
      // The link is always built from the app's own configured address, never from the request.
      link: { label: "Choose a new password", url: `${siteUrl()}/reset?token=${token}` },
    });
  } else {
    await securityLog("auth.reset_requested.no_match");
  }
  return { sent: true };
}

/** Step 2 of "forgot password": the emailed token plus a new password. */
export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const { ip } = await requestMeta();
  const limit = await rateLimit(`reset:use:${ip}`, 10, 60 * 60);
  if (!limit.ok) return { error: "Too many attempts. Try again later." };
  const token = String(form.get("token") ?? "").slice(0, 100);
  const password = String(form.get("password") ?? "");
  const row = token ? await db.passwordReset.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } }) : null;
  if (!row || row.usedAt || row.expiresAt <= new Date()) return { error: "This link has expired or was already used. Ask for a new one." };

  const problem = passwordProblem(password);
  if (problem) return { error: problem };
  if (await isBreachedPassword(password)) return { error: "This password has appeared in a known data breach. Please choose a different one." };

  // Single use: only the request that flips usedAt may change the password.
  const claimed = await db.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) return { error: "This link has expired or was already used. Ask for a new one." };
  await db.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
  await revokeOtherSessions(row.userId);
  await logEvent(row.user.factoryId, { id: row.user.id, name: row.user.name }, "auth.password_reset", "by emailed link; all sessions signed out");
  await sendEmail({
    to: row.user.email,
    subject: "Your password was changed",
    lines: [`Hello ${row.user.name},`, "The password for your account was just changed and every device was signed out.", "If this was not you, contact the workspace owner straight away."],
  });
  redirect("/login?reset=1");
}

const SignupSchema = z.object({
  factory: z.string().min(2, "Business name is required").max(120),
  city: z.string().max(80).optional(),
  name: z.string().min(2, "Your name is required").max(80),
  email: z.email("Enter a valid email").max(254),
  phone: z.string().max(20).optional(),
  password: z.string(),
});

/** First-time setup. Creates the one workspace and its owner; closed once a workspace exists. */
export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const { ip } = await requestMeta();
  if (!(await signupOpen())) {
    await securityLog("signup.closed");
    return { error: "This workspace is already set up. Ask the owner to add you in Settings." };
  }
  const parsed = SignupSchema.safeParse({
    factory: String(form.get("factory") ?? "").trim(),
    city: String(form.get("city") ?? "").trim() || undefined,
    name: String(form.get("name") ?? "").trim(),
    email: String(form.get("email") ?? "").trim().toLowerCase(),
    phone: String(form.get("phone") ?? "").trim() || undefined,
    password: String(form.get("password") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;

  const limit = await rateLimit(`signup:ip:${ip}`, 5, 60 * 60);
  if (!limit.ok) return { error: "Too many attempts from this network. Try again later." };
  if (!(await verifyTurnstile(form.get("cf-turnstile-response") as string | null, ip))) return { error: "Please complete the security check." };

  const pwProblem = passwordProblem(d.password);
  if (pwProblem) return { error: pwProblem };
  if (await isBreachedPassword(d.password)) {
    return { error: "This password has appeared in a known data breach. Please choose a different one." };
  }
  if (await db.user.findUnique({ where: { email: d.email } })) {
    return { error: "An account with this email already exists. Sign in instead." };
  }

  const factory = await db.factory.create({
    data: {
      name: d.factory,
      city: d.city,
      users: {
        create: { name: d.name, email: d.email, phone: normalisePhone(d.phone), role: "owner", passwordHash: await hashPassword(d.password) },
      },
    },
    include: { users: true },
  });
  const owner = factory.users[0];
  await logEvent(factory.id, { id: owner.id, name: owner.name }, "factory.created", d.factory);
  await startSession(owner.id);
  redirect("/app?welcome=1");
}

export async function logout() {
  const s = await getSession();
  if (s) await logEvent(s.user.factoryId, { id: s.user.id, name: s.user.name }, "auth.logout");
  await endSession();
  redirect("/login");
}

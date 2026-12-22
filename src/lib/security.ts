import "server-only";
import crypto from "node:crypto";
import { headers } from "next/headers";
import { db } from "./db";

// ---------------------------------------------------------------- request metadata

/** Client IP and user agent for audit logs and rate limits (Vercel / proxies set x-forwarded-for). */
export async function requestMeta(): Promise<{ ip: string; userAgent: string }> {
  try {
    const h = await headers();
    const ip = (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim().slice(0, 64);
    return { ip, userAgent: (h.get("user-agent") ?? "").slice(0, 300) };
  } catch {
    return { ip: "unknown", userAgent: "" };
  }
}

/**
 * Cross-site request check for route handlers that change or reveal data
 * (server actions get this from the framework; plain routes do not).
 */
export function sameOrigin(req: { headers: Headers }): boolean {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return req.headers.get("sec-fetch-site") === "same-origin";
}

// ---------------------------------------------------------------- tokens

/** 256-bit random token from the OS CSPRNG, URL-safe. */
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}
export function sha256(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

// ---------------------------------------------------------------- rate limits

/**
 * Fixed-window rate limit stored in the database, so it holds across server instances.
 * Returns ok=false once `limit` hits happen inside `windowSec`.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<{ ok: boolean; retryAfter: number }> {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowSec * 1000);
  const row = await db.rateLimit.findUnique({ where: { key } });
  if (!row || row.resetAt <= now) {
    await db.rateLimit.upsert({ where: { key }, create: { key, count: 1, resetAt }, update: { count: 1, resetAt } });
    return { ok: true, retryAfter: 0 };
  }
  const updated = await db.rateLimit.update({ where: { key }, data: { count: { increment: 1 } } });
  const retryAfter = Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000);
  return { ok: updated.count <= limit, retryAfter };
}

export async function clearRateLimit(key: string) {
  await db.rateLimit.deleteMany({ where: { key } });
}

/** Per-workspace daily cap on AI calls (cost protection). Throws a user-facing error when exceeded. */
export async function consumeAiQuota(factoryId: string) {
  const f = await db.factory.findUnique({ where: { id: factoryId }, select: { aiDailyLimit: true } });
  const day = new Date().toISOString().slice(0, 10);
  const limit = f?.aiDailyLimit ?? 300;
  const r = await rateLimit(`ai:${factoryId}:${day}`, limit, 86400);
  if (!r.ok) throw new Error("Daily AI limit reached. AI drafts resume tomorrow.");
}

// ---------------------------------------------------------------- passwords

export const PASSWORD_MIN = 15; // NIST SP 800-63B minimum when MFA is not enforced
export const PASSWORD_MAX = 256;

/** Length rules only (no composition rules, per NIST). Returns an error message or null. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters. A short sentence works well, e.g. “stitch 480 indigo shirts by friday”.`;
  if (pw.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

/**
 * Have I Been Pwned k-anonymity check: only the first 5 hex characters of the SHA-1 hash leave the server.
 * Returns true when the password appears in known breaches. Fails open (returns false) if the service is unreachable.
 */
export async function isBreachedPassword(pw: string): Promise<boolean> {
  if (process.env.HIBP_DISABLED === "1") return false;
  const hash = crypto.createHash("sha1").update(pw).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split("\n").some((line) => {
      const [s, count] = line.trim().split(":");
      return s === suffix && Number(count) > 0;
    });
  } catch {
    console.warn("[security] breached-password check unavailable");
    return false;
  }
}

// ---------------------------------------------------------------- bot protection

export const turnstileSiteKey = () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

/** Cloudflare Turnstile verification. Disabled (returns true) until both keys are configured; fails closed after. */
export async function verifyTurnstile(token: string | null, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || !turnstileSiteKey()) return true;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token, remoteip: ip });
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- audit

/** Security log entry that is not tied to a workspace (e.g. failed login for an unknown email). */
export async function securityLog(action: string, detail?: string) {
  const { ip, userAgent } = await requestMeta();
  await db.securityLog.create({ data: { action, detail: detail?.slice(0, 500), ip, userAgent } });
}

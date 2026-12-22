/** Two-step sign-in, emailed password reset, step-up export, per-user limits and housekeeping. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { jar } from "./helpers/next-mocks";
import { makeTenant, signInAs } from "./helpers/fixtures";
import { db } from "@/lib/db";
import { actingUser, getUser, hashPassword } from "@/lib/auth";
import { open, seal } from "@/lib/crypto";
import { checkSecondStep, issueRecoveryCodes } from "@/lib/mfa";
import { sameOrigin } from "@/lib/security";
import { base32Decode, base32Encode, codeAt, currentStep, newSecret, verifyCode } from "@/lib/totp";
import { login, requestPasswordReset, resetPassword, verifySecondStep } from "@/app/(auth)/actions";
import { beginTwoStep, confirmTwoStep, disableTwoStep } from "@/app/app/security-actions";
import { GET as exportGet, POST as exportPost } from "@/app/api/export/workspace/route";
import { GET as cleanup } from "@/app/api/cron/cleanup/route";

const PW = "a long and unusual pass phrase 5521";
let T: Awaited<ReturnType<typeof makeTenant>>;

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
/** Runs a server action and returns its redirect target, its returned state, or its error message. */
const run = async <R>(fn: () => Promise<R>): Promise<{ redirect?: string; state?: R; error?: string }> => {
  try {
    return { state: await fn() };
  } catch (e) {
    const m = (e as Error).message;
    return m.startsWith("REDIRECT:") ? { redirect: m.slice(9) } : { error: m };
  }
};
const signOut = () => {
  jar.token = null;
  jar.cookies = {};
};
const owner = () => db.user.findUniqueOrThrow({ where: { id: T.owner.id } });

beforeAll(async () => {
  T = await makeTenant("H");
  await db.user.update({ where: { id: T.owner.id }, data: { email: "owner@h.test", passwordHash: await hashPassword(PW) } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("authenticator codes", () => {
  it("matches the RFC 6238 test vector", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
    expect(codeAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(codeAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
  });

  it("accepts the current code, allows one step of clock drift, and refuses reuse", () => {
    const secret = newSecret();
    const now = Date.now();
    const step = currentStep(now);
    expect(verifyCode(secret, codeAt(secret, step), null, now)).toBe(step);
    expect(verifyCode(secret, codeAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(verifyCode(secret, codeAt(secret, step - 3), null, now)).toBeNull();
    expect(verifyCode(secret, codeAt(secret, step), step, now)).toBeNull(); // already used
    expect(verifyCode(secret, "12345", null, now)).toBeNull();
  });

  it("encrypts stored secrets and detects tampering", () => {
    const sealed = seal("JBSWY3DPEHPK3PXP");
    expect(sealed).not.toContain("JBSWY3DPEHPK3PXP");
    expect(open(sealed)).toBe("JBSWY3DPEHPK3PXP");
    const parts = sealed.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
    expect(open(parts.join("."))).toBeNull();
  });
});

describe("two-step sign-in", () => {
  let secret = "";
  let recovery: string[] = [];

  it("is switched on only after a correct code, and returns recovery codes once", async () => {
    jar.ip = "198.51.100.60";
    await signInAs(T.owner.id);
    await beginTwoStep();
    secret = open((await owner()).totpSecretEnc)!;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect((await owner()).totpEnabledAt).toBeNull();

    const wrong = await confirmTwoStep(undefined, fd({ code: "000000" }));
    expect(wrong?.error).toBeTruthy();
    expect((await owner()).totpEnabledAt).toBeNull();

    const ok = await confirmTwoStep(undefined, fd({ code: codeAt(secret, currentStep()) }));
    expect(ok?.codes).toHaveLength(10);
    recovery = ok!.codes!;
    const u = await owner();
    expect(u.totpEnabledAt).not.toBeNull();
    // Only hashes are stored.
    expect(u.recoveryCodes).not.toContain(recovery[0]);
  });

  it("a correct password alone no longer signs in", async () => {
    signOut();
    jar.ip = "198.51.100.61";
    const r = await run(() => login(undefined, fd({ email: "owner@h.test", password: PW })));
    expect(r.redirect).toMatch(/^\/login\/verify/);
    expect(jar.token).toBeNull();
    expect(await getUser()).toBeNull();
    expect(await db.loginChallenge.count({ where: { userId: T.owner.id } })).toBe(1);
  });

  it("a wrong code is counted; the right code signs in and cannot be replayed", async () => {
    const bad = await run(() => verifySecondStep(undefined, fd({ code: "111111" })));
    expect(bad.state?.error).toMatch(/4 tries left/);
    expect(jar.token).toBeNull();

    // Move past the step used during setup so this code is fresh.
    await db.user.update({ where: { id: T.owner.id }, data: { totpLastStep: currentStep() - 5 } });
    const code = codeAt(secret, currentStep());
    const good = await run(() => verifySecondStep(undefined, fd({ code, next: "/app/orders" })));
    expect(good.redirect).toBe("/app/orders");
    expect(jar.token).not.toBeNull();
    expect(await db.loginChallenge.count({ where: { userId: T.owner.id } })).toBe(0);

    // The same code again, as an attacker who saw it would try.
    expect(await checkSecondStep(await owner(), code)).toBeNull();
  });

  it("locks the challenge after five wrong codes", async () => {
    signOut();
    jar.ip = "198.51.100.62";
    await run(() => login(undefined, fd({ email: "owner@h.test", password: PW })));
    let last: Awaited<ReturnType<typeof run>> = {};
    for (let i = 0; i < 5; i++) last = await run(() => verifySecondStep(undefined, fd({ code: "222222" })));
    expect(last.redirect).toBe("/login?expired=1");
    // Even the right code is now refused: the challenge is gone.
    await db.user.update({ where: { id: T.owner.id }, data: { totpLastStep: currentStep() - 5 } });
    const after = await run(() => verifySecondStep(undefined, fd({ code: codeAt(secret, currentStep()) })));
    expect(after.redirect).toBe("/login?expired=1");
    expect(jar.token).toBeNull();
  });

  it("a recovery code signs in once only", async () => {
    signOut();
    jar.ip = "198.51.100.63";
    await run(() => login(undefined, fd({ email: "owner@h.test", password: PW })));
    const first = await run(() => verifySecondStep(undefined, fd({ code: recovery[0].toUpperCase() })));
    expect(first.redirect).toBe("/app");
    expect(JSON.parse((await owner()).recoveryCodes!)).toHaveLength(9);

    signOut();
    await run(() => login(undefined, fd({ email: "owner@h.test", password: PW })));
    const again = await run(() => verifySecondStep(undefined, fd({ code: recovery[0] })));
    expect(again.state?.error).toBeTruthy();
    expect(jar.token).toBeNull();
  });

  it("turning it off needs the password and a code", async () => {
    signOut();
    await signInAs(T.owner.id);
    expect((await disableTwoStep(undefined, fd({ password: "wrong password entirely", code: recovery[1] })))?.error).toMatch(/password/i);
    expect((await disableTwoStep(undefined, fd({ password: PW, code: "000000" })))?.error).toBeTruthy();
    expect((await owner()).totpEnabledAt).not.toBeNull();
    expect(await disableTwoStep(undefined, fd({ password: PW, code: recovery[1] }))).toBeUndefined();
    const u = await owner();
    expect(u.totpEnabledAt).toBeNull();
    expect(u.totpSecretEnc).toBeNull();
    expect(u.recoveryCodes).toBeNull();
  });

  it("recovery codes are single-use even when two requests race", async () => {
    await db.user.update({ where: { id: T.owner.id }, data: { totpSecretEnc: seal(newSecret()), totpEnabledAt: new Date() } });
    const [code] = await issueRecoveryCodes(T.owner.id);
    const u = await owner();
    const results = await Promise.all([checkSecondStep(u, code), checkSecondStep(u, code)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await db.user.update({ where: { id: T.owner.id }, data: { totpSecretEnc: null, totpEnabledAt: null, recoveryCodes: null } });
  });
});

describe("password reset by email", () => {
  /** Captures the email the app would send, instead of calling the provider. */
  function captureEmail() {
    const sent: { to: string; subject: string; text: string }[] = [];
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "Desk <no-reply@example.test>");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://desk.example.test");
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      expect(url).toBe("https://api.resend.com/emails");
      const b = JSON.parse(init.body);
      sent.push({ to: b.to[0], subject: b.subject, text: b.text });
      return new Response("{}", { status: 200 });
    });
    return sent;
  }

  it("answers the same way for unknown emails and sends nothing", async () => {
    signOut();
    jar.ip = "198.51.100.70";
    const sent = captureEmail();
    const r = await requestPasswordReset(undefined, fd({ email: "nobody@h.test" }));
    expect(r).toEqual({ sent: true });
    expect(sent).toHaveLength(0);
    expect(await db.passwordReset.count()).toBe(0);
  });

  it("does not create reset links when email is not configured", async () => {
    jar.ip = "198.51.100.71";
    const r = await requestPasswordReset(undefined, fd({ email: "owner@h.test" }));
    expect(r).toEqual({ sent: true });
    expect(await db.passwordReset.count()).toBe(0);
  });

  it("emails a link built from the configured address; the link works once and signs out every device", async () => {
    jar.ip = "198.51.100.72";
    const sent = captureEmail();
    const oldSession = await signInAs(T.owner.id);
    signOut();

    expect(await requestPasswordReset(undefined, fd({ email: "Owner@H.test" }))).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("owner@h.test");
    const token = sent[0].text.match(/https:\/\/desk\.example\.test\/reset\?token=([\w-]+)/)?.[1];
    expect(token).toBeTruthy();
    // Only the hash is stored.
    expect(await db.passwordReset.findUnique({ where: { tokenHash: token! } })).toBeNull();

    expect((await resetPassword(undefined, fd({ token: token!, password: "short" })))?.error).toMatch(/at least 15/);
    const NEW = "brand new pass phrase for resets 88";
    const done = await run(() => resetPassword(undefined, fd({ token: token!, password: NEW })));
    expect(done.redirect).toBe("/login?reset=1");
    expect((await db.session.findUnique({ where: { id: oldSession.id } }))?.revokedAt).not.toBeNull();
    expect(sent.at(-1)?.subject).toMatch(/password was changed/i);

    // Used links are dead.
    const again = await resetPassword(undefined, fd({ token: token!, password: "another long pass phrase 4411" }));
    expect(again?.error).toMatch(/expired or was already used/);

    // The new password works; the old one does not.
    jar.ip = "198.51.100.73";
    expect((await run(() => login(undefined, fd({ email: "owner@h.test", password: PW })))).state?.error).toBe("Invalid email or password.");
    expect((await run(() => login(undefined, fd({ email: "owner@h.test", password: NEW })))).redirect).toBe("/app");
    await db.user.update({ where: { id: T.owner.id }, data: { passwordHash: await hashPassword(PW) } });
  });

  it("refuses an expired link", async () => {
    jar.ip = "198.51.100.74";
    const sent = captureEmail();
    signOut();
    await requestPasswordReset(undefined, fd({ email: "owner@h.test" }));
    const token = sent[0].text.match(/token=([\w-]+)/)![1];
    await db.passwordReset.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await resetPassword(undefined, fd({ token, password: "a perfectly fine long pass phrase 7" }));
    expect(r?.error).toMatch(/expired/);
  });
});

describe("full data export", () => {
  const post = (password: string, headers: Record<string, string> = { origin: "http://localhost", host: "localhost" }) => {
    const body = new FormData();
    body.set("password", password);
    return exportPost(new NextRequest("http://localhost/api/export/workspace", { method: "POST", headers, body }));
  };

  it("cannot be started by a link, from another site, or without the password", async () => {
    signOut();
    await signInAs(T.owner.id);
    expect((await exportGet()).status).toBe(405);
    expect((await post(PW, { origin: "https://evil.example", host: "localhost" })).status).toBe(403);
    expect((await post("not the password at all")).status).toBe(403);
  });

  it("with the password, returns the data without any secrets", async () => {
    await db.user.update({ where: { id: T.owner.id }, data: { totpSecretEnc: seal(newSecret()), recoveryCodes: JSON.stringify(["abc"]) } });
    const res = await post(PW);
    expect(res.status).toBe(200);
    const json = await res.text();
    expect(json).toContain(T.factory.id);
    for (const secret of ["passwordHash", "totpSecretEnc", "recoveryCodes", "tokenHash"]) expect(json).not.toContain(secret);
    await db.user.update({ where: { id: T.owner.id }, data: { totpSecretEnc: null, recoveryCodes: null } });
  });

  it("a supervisor is refused", async () => {
    await signInAs(T.supervisor.id);
    expect((await post(PW)).status).toBe(403);
  });
});

describe("limits and housekeeping", () => {
  it("checks the origin of plain route requests", () => {
    const h = (o: Record<string, string>) => ({ headers: new Headers(o) });
    expect(sameOrigin(h({ origin: "https://desk.example", host: "desk.example" }))).toBe(true);
    expect(sameOrigin(h({ origin: "https://evil.example", host: "desk.example" }))).toBe(false);
    expect(sameOrigin(h({ host: "desk.example", "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(sameOrigin(h({ host: "desk.example" }))).toBe(false);
  });

  it("stops one person making more than 120 changes a minute", async () => {
    await signInAs(T.supervisor.id);
    await db.rateLimit.deleteMany({ where: { key: `act:${T.supervisor.id}` } });
    for (let i = 0; i < 120; i++) await actingUser();
    await expect(actingUser()).rejects.toThrow(/too fast/);
    await db.rateLimit.deleteMany({ where: { key: `act:${T.supervisor.id}` } });
  });

  it("the cleanup job needs its secret and removes only dead data", async () => {
    const call = (auth?: string) => cleanup(new NextRequest("http://localhost/api/cron/cleanup", { headers: auth ? { authorization: auth } : {} }));
    expect((await call()).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-secret-for-tests");
    expect((await call("Bearer wrong")).status).toBe(401);

    const old = new Date(Date.now() - 10 * 86_400_000);
    const dead = await db.session.create({ data: { userId: T.owner.id, tokenHash: "dead-session-hash", expiresAt: old } });
    const live = await signInAs(T.owner.id);
    await db.rateLimit.create({ data: { key: "old-window", count: 3, resetAt: old } });
    const orders = await db.saleOrder.count();

    const res = await call("Bearer cron-secret-for-tests");
    expect(res.status).toBe(200);
    expect(await db.session.findUnique({ where: { id: dead.id } })).toBeNull();
    expect(await db.session.findUnique({ where: { id: live.id } })).not.toBeNull();
    expect(await db.rateLimit.findUnique({ where: { key: "old-window" } })).toBeNull();
    expect(await db.saleOrder.count()).toBe(orders);
  });
});

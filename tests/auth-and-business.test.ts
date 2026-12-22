/** Authentication, sessions, input validation, race safety and webhook security. */
import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { jar } from "./helpers/next-mocks";
import { db } from "@/lib/db";
import { getUser, hashPassword, signupOpen } from "@/lib/auth";
import { login, logout, signup } from "@/app/(auth)/actions";
import * as actions from "@/app/app/actions";
import { GET as verifyWebhook, POST as webhook } from "@/app/api/whatsapp/webhook/route";
import { applyProduction } from "@/lib/production";
import { makeTenant, signInAs } from "./helpers/fixtures";
import { NextRequest } from "next/server";

let T: Awaited<ReturnType<typeof makeTenant>>;
const PW = "correct horse battery staple factory";
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const attempt = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return "ok";
  } catch (e) {
    return (e as Error).message;
  }
};

beforeAll(async () => {
  T = await makeTenant("T");
  await db.user.update({ where: { id: T.owner.id }, data: { email: "login@t.test", passwordHash: await hashPassword(PW) } });
});

describe("one-time setup", () => {
  it("is closed once a workspace exists, so strangers cannot create accounts", async () => {
    jar.ip = "198.51.100.40";
    expect(await signupOpen()).toBe(false);
    const before = await db.factory.count();
    const r = await signup(undefined, fd({ factory: "Intruder Garments", name: "Someone Else", email: "intruder@t.test", password: "a long and unusual pass phrase 9431" }));
    expect(r?.error).toMatch(/already set up/);
    expect(await db.factory.count()).toBe(before);
    expect(await db.user.findUnique({ where: { email: "intruder@t.test" } })).toBeNull();
  });
});

describe("login", () => {
  it("uses one generic error for unknown email and wrong password", async () => {
    jar.ip = "198.51.100.1";
    const a = await login(undefined, fd({ email: "nobody@t.test", password: "whatever-password" }));
    const b = await login(undefined, fd({ email: "login@t.test", password: "wrong-password-here" }));
    expect(a?.error).toBe("Invalid email or password.");
    expect(b?.error).toBe(a?.error);
  });

  it("creates a server-side session on success and logout revokes it", async () => {
    jar.ip = "198.51.100.2";
    expect(await attempt(() => login(undefined, fd({ email: "login@t.test", password: PW })))).toBe("REDIRECT:/app");
    const token = jar.token!;
    expect(token.length).toBeGreaterThanOrEqual(43); // 256-bit token
    expect((await getUser())?.id).toBe(T.owner.id);
    const stored = await db.session.findFirst({ where: { userId: T.owner.id }, orderBy: { createdAt: "desc" } });
    expect(stored?.tokenHash).not.toBe(token); // only the hash is stored
    await attempt(() => logout());
    jar.token = token; // replaying the old cookie must not work
    expect(await getUser()).toBeNull();
  });

  it("rate limits repeated failures per account", async () => {
    jar.ip = "198.51.100.3";
    let last: string | undefined;
    for (let i = 0; i < 10; i++) last = (await login(undefined, fd({ email: "login@t.test", password: `wrong-${i}-xxxxxxxx` })))?.error;
    expect(last).toMatch(/too many attempts/i);
  });

  it("expires idle sessions", async () => {
    const s = await signInAs(T.owner.id);
    await db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date(Date.now() - 4 * 86400000) } });
    expect(await getUser()).toBeNull();
  });

  it("password change revokes other sessions", async () => {
    await db.rateLimit.deleteMany();
    const other = await signInAs(T.owner.id);
    await signInAs(T.owner.id);
    await actions.changePassword(fd({ current: PW, next: "a brand new long passphrase 2026" }));
    expect((await db.session.findUnique({ where: { id: other.id } }))?.revokedAt).not.toBeNull();
    expect(await getUser()).not.toBeNull(); // current device stays signed in
  });
});

describe("input validation and business logic", () => {
  beforeAll(async () => {
    await signInAs(T.owner.id);
  });

  it("rejects negative quantities and prices", async () => {
    expect(await attempt(() => actions.updateOrder(T.draft.id, fd({ styleName: "X", quantity: "-5" })))).toMatch(/negative/i);
    expect(await attempt(() => actions.updateOrder(T.draft.id, fd({ styleName: "X", quantity: "10", unitPrice: "-1" })))).toMatch(/negative/i);
  });

  it("stores money as integer paise", async () => {
    await actions.updateOrder(T.draft.id, fd({ styleName: "X", quantity: "10", unitPrice: "385.5" }));
    expect((await db.saleOrder.findUnique({ where: { id: T.draft.id } }))?.unitPriceMinor).toBe(38550);
  });

  it("approves a draft only once even when clicked twice at the same time", async () => {
    const so = await db.saleOrder.create({ data: { factoryId: T.factory.id, number: "SO-900", styleName: "Race", quantity: 5 } });
    await Promise.all([actions.approveOrder(so.id), actions.approveOrder(so.id)]);
    const approvals = await db.event.count({ where: { factoryId: T.factory.id, action: "so.approved", detail: "SO-900" } });
    expect(approvals).toBe(1);
  });

  it("never loses concurrent production updates and caps at the lot target", async () => {
    await Promise.all(
      Array.from({ length: 5 }, () => applyProduction({ factoryId: T.factory.id, lotId: T.lot.id, stage: "cutting", qty: 30, byName: "t", source: "app" })),
    );
    expect((await db.lot.findUnique({ where: { id: T.lot.id } }))?.cut).toBe(150);
    await applyProduction({ factoryId: T.factory.id, lotId: T.lot.id, stage: "cutting", qty: 500, byName: "t", source: "app" });
    expect((await db.lot.findUnique({ where: { id: T.lot.id } }))?.cut).toBe(200);
  });

  it("rejects uploads whose bytes are not an image or PDF", async () => {
    const f = fd({ text: "" });
    f.set("file", new File([Buffer.from("<script>alert(1)</script>")], "po.png", { type: "image/png" }));
    expect(await attempt(() => actions.createOrderFromInput(f))).toMatch(/PNG, JPG, WEBP or PDF/);
  });
});

describe("WhatsApp webhook", () => {
  const sign = (body: string) => "sha256=" + crypto.createHmac("sha256", "test-app-secret").update(body).digest("hex");
  const req = (body: string, sig?: string) =>
    new NextRequest("http://localhost/api/whatsapp/webhook", { method: "POST", body, headers: sig ? { "x-hub-signature-256": sig } : {} });

  it("verifies the subscription token", async () => {
    const ok = await verifyWebhook(new NextRequest("http://localhost/x?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=42"));
    const bad = await verifyWebhook(new NextRequest("http://localhost/x?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42"));
    expect(await ok.text()).toBe("42");
    expect(bad.status).toBe(403);
  });

  it("rejects unsigned and wrongly signed payloads", async () => {
    expect((await webhook(req("{}"))).status).toBe(401);
    expect((await webhook(req("{}", sign("{other}")))).status).toBe(401);
  });

  it("processes a signed supervisor update once, even if delivered twice", async () => {
    await db.factory.update({ where: { id: T.factory.id }, data: { waPhoneNumberId: "555000111" } });
    await db.user.update({ where: { id: T.supervisor.id }, data: { phone: "919777766666" } });
    const lot = await db.lot.create({ data: { factoryId: T.factory.id, number: "LOT-777", saleOrderId: T.approved.id, targetQty: 100 } });
    const body = JSON.stringify({
      entry: [{ changes: [{ value: { metadata: { phone_number_id: "555000111" }, messages: [{ id: "wamid.X1", from: "919777766666", type: "text", text: { body: "LOT-777 cutting 40" } }] } }] }],
    });
    expect((await webhook(req(body, sign(body)))).status).toBe(200);
    expect((await webhook(req(body, sign(body)))).status).toBe(200);
    expect((await db.lot.findUnique({ where: { id: lot.id } }))?.cut).toBe(40);
  });

  it("ignores production updates from numbers that are not team members", async () => {
    const lot = await db.lot.findFirst({ where: { factoryId: T.factory.id, number: "LOT-777" } });
    const body = JSON.stringify({
      entry: [{ changes: [{ value: { metadata: { phone_number_id: "555000111" }, messages: [{ id: "wamid.X2", from: "919000000999", type: "text", text: { body: "LOT-777 cutting 60" } }] } }] }],
    });
    await webhook(req(body, sign(body)));
    expect((await db.lot.findUnique({ where: { id: lot!.id } }))?.cut).toBe(40);
  });
});

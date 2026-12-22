/**
 * Cross-tenant authorization tests (checklist §3 / §20): a signed-in owner of factory B
 * tries to read, change and delete every resource type of factory A. Nothing may change.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "./helpers/next-mocks";
import { db } from "@/lib/db";
import * as actions from "@/app/app/actions";
import { GET as exportOrders } from "@/app/api/export/orders/route";
import { POST as exportWorkspace } from "@/app/api/export/workspace/route";
import { hashPassword } from "@/lib/auth";
import { NextRequest } from "next/server";
import { makeTenant, signInAs } from "./helpers/fixtures";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

/** Run an action and swallow the expected failure; the assertions check the database afterwards. */
async function attempt(fn: () => Promise<unknown>) {
  try {
    await fn();
    return "ok";
  } catch (e) {
    return (e as Error).message;
  }
}

beforeAll(async () => {
  A = await makeTenant("A");
  B = await makeTenant("B");
  await signInAs(B.owner.id); // attacker: owner of factory B
});

describe("tenant B cannot touch tenant A", () => {
  it("cannot edit, approve, cancel or delete A's sale orders", async () => {
    expect(await attempt(() => actions.updateOrder(A.draft.id, fd({ styleName: "HACKED", quantity: "1" })))).toMatch(/not found/i);
    expect(await attempt(() => actions.approveOrder(A.draft.id))).toMatch(/not found/i);
    expect(await attempt(() => actions.setOrderStatus(A.approved.id, "cancelled"))).toMatch(/not found/i);
    expect(await attempt(() => actions.deleteDraftOrder(A.draft.id))).toMatch(/not found/i);
    expect(await attempt(() => actions.draftPOForOrder(A.approved.id))).toMatch(/not found/i);
    expect(await attempt(() => actions.createLot(A.approved.id, fd({ qty: "5" })))).toMatch(/not found/i);
    const draft = await db.saleOrder.findUnique({ where: { id: A.draft.id } });
    expect(draft?.styleName).toBe("Draft A");
    expect(draft?.status).toBe("draft");
    expect((await db.saleOrder.findUnique({ where: { id: A.approved.id } }))?.status).toBe("in_production");
  });

  it("cannot edit, approve, send or delete A's purchase orders", async () => {
    expect(await attempt(() => actions.updatePO(A.po.id, fd({ fabric: "HACKED", quantity: "1" })))).toMatch(/not found/i);
    expect(await attempt(() => actions.approvePO(A.po.id))).toMatch(/not found/i);
    expect(await attempt(() => actions.sendPO(A.po.id))).toMatch(/not found/i);
    expect(await attempt(() => actions.deleteDraftPO(A.po.id))).toMatch(/not found/i);
    const po = await db.purchaseOrder.findUnique({ where: { id: A.po.id } });
    expect(po?.fabric).toBe("Denim");
    expect(po?.status).toBe("draft");
  });

  it("cannot record production on or dispatch A's lots", async () => {
    expect(await attempt(() => actions.recordProduction(A.lot.id, fd({ stage: "cutting", qty: "50" })))).toMatch(/not found/i);
    expect(await attempt(() => actions.dispatchLot(A.lot.id))).toMatch(/not found/i);
    const lot = await db.lot.findUnique({ where: { id: A.lot.id } });
    expect(lot?.cut).toBe(0);
    expect(lot?.stage).toBe("cutting");
  });

  it("cannot edit or delete A's buyers and mills", async () => {
    await attempt(() => actions.saveBuyer(fd({ id: A.buyer.id, name: "HACKED" })));
    await attempt(() => actions.deleteBuyer(A.buyer.id));
    await attempt(() => actions.saveMill(fd({ id: A.mill.id, name: "HACKED" })));
    await attempt(() => actions.deleteMill(A.mill.id));
    expect((await db.buyer.findUnique({ where: { id: A.buyer.id } }))?.name).toBe("Buyer A");
    expect((await db.mill.findUnique({ where: { id: A.mill.id } }))?.name).toBe("Mill A");
  });

  it("cannot remove, reset or sign out A's team members", async () => {
    const aSession = await db.session.create({ data: { userId: A.supervisor.id, tokenHash: "a-session", expiresAt: new Date(Date.now() + 86400000) } });
    await attempt(() => actions.removeMember(A.supervisor.id));
    expect(await attempt(() => actions.resetMemberPassword(A.supervisor.id, fd({ password: "a-very-long-new-password-123" })))).toMatch(/not found/i);
    await attempt(() => actions.revokeSession(aSession.id));
    expect(await db.user.findUnique({ where: { id: A.supervisor.id } })).not.toBeNull();
    expect((await db.session.findUnique({ where: { id: aSession.id } }))?.revokedAt).toBeNull();
  });

  it("cannot link A's buyer or mill into B's own documents", async () => {
    await actions.updateOrder(B.draft.id, fd({ styleName: "B style", quantity: "10", buyerId: A.buyer.id }));
    expect((await db.saleOrder.findUnique({ where: { id: B.draft.id } }))?.buyerId).toBeNull();
    await actions.updatePO(B.po.id, fd({ fabric: "Denim", quantity: "5", millId: A.mill.id, saleOrderId: A.approved.id }));
    const po = await db.purchaseOrder.findUnique({ where: { id: B.po.id } });
    expect(po?.millId).toBeNull();
    expect(po?.saleOrderId).toBeNull();
  });

  it("exports contain only B's data", async () => {
    const csv = await (await exportOrders()).text();
    expect(csv).toContain("Approved B");
    expect(csv).not.toContain("Approved A");
    // The full export asks for the owner’s password again.
    await db.user.update({ where: { id: B.owner.id }, data: { passwordHash: await hashPassword("export pass phrase for tests 31") } });
    const body = new FormData();
    body.set("password", "export pass phrase for tests 31");
    const res = await exportWorkspace(new NextRequest("http://localhost/api/export/workspace", { method: "POST", headers: { origin: "http://localhost", host: "localhost" }, body }));
    expect(res.status).toBe(200);
    const json = await res.text();
    expect(json).not.toContain(A.factory.id);
    expect(json).not.toContain("passwordHash");
  });
});

describe("function-level checks", () => {
  it("a supervisor cannot approve, delete, manage the team or delete the workspace", async () => {
    await signInAs(B.supervisor.id);
    const other = await db.saleOrder.create({ data: { factoryId: B.factory.id, number: "SO-150", styleName: "S", quantity: 10 } });
    expect(await attempt(() => actions.approveOrder(other.id))).toMatch(/owner or manager/i);
    expect(await attempt(() => actions.deleteDraftOrder(other.id))).toMatch(/owner or manager/i);
    expect(await attempt(() => actions.addMember(fd({ name: "X", email: "x@t.test", role: "manager", password: "a-very-long-new-password-123" })))).toMatch(/owner/i);
    expect(await attempt(() => actions.deleteWorkspace(fd({ confirm: B.factory.name, password: "x" })))).toMatch(/owner/i);
    expect((await db.saleOrder.findUnique({ where: { id: other.id } }))?.status).toBe("draft");
    expect(await db.factory.findUnique({ where: { id: B.factory.id } })).not.toBeNull();
  });

  it("an owner cannot create another owner through the role field (mass assignment)", async () => {
    await signInAs(B.owner.id);
    expect(await attempt(() => actions.addMember(fd({ name: "Evil", email: "evil@t.test", role: "owner", password: "a-very-long-new-password-123" })))).not.toBe("ok");
    expect(await db.user.findUnique({ where: { email: "evil@t.test" } })).toBeNull();
  });

  it("signed-out requests are redirected to login", async () => {
    const { jar } = await import("./helpers/next-mocks");
    jar.token = null;
    expect(await attempt(() => actions.approveOrder(B.draft.id))).toBe("REDIRECT:/login");
    expect((await exportOrders()).status).toBe(401);
  });
});

import crypto from "node:crypto";
import { db } from "@/lib/db";
import { jar } from "./next-mocks";

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const PASSWORD_HASH = "$2b$04$0000000000000000000000.1kGv6dVNzRCkXtDFZYJYNg0p2QR7Ge"; // never matches

/** A factory with owner + supervisor and one of every record type. */
export async function makeTenant(tag: string) {
  const factory = await db.factory.create({ data: { name: `Factory ${tag}`, soSeq: 1, poSeq: 1, lotSeq: 1 } });
  const owner = await db.user.create({
    data: { factoryId: factory.id, name: `Owner ${tag}`, email: `owner-${tag}-${crypto.randomUUID()}@t.test`, role: "owner", passwordHash: PASSWORD_HASH, phone: `9190000${tag === "A" ? "11111" : "22222"}` },
  });
  const supervisor = await db.user.create({
    data: { factoryId: factory.id, name: `Sup ${tag}`, email: `sup-${tag}-${crypto.randomUUID()}@t.test`, role: "supervisor", passwordHash: PASSWORD_HASH },
  });
  const buyer = await db.buyer.create({ data: { factoryId: factory.id, name: `Buyer ${tag}`, phone: `9188888${tag === "A" ? "11111" : "22222"}` } });
  const mill = await db.mill.create({ data: { factoryId: factory.id, name: `Mill ${tag}`, fabrics: "denim" } });
  const draft = await db.saleOrder.create({ data: { factoryId: factory.id, number: "SO-101", buyerId: buyer.id, styleName: `Draft ${tag}`, quantity: 100 } });
  const approved = await db.saleOrder.create({
    data: { factoryId: factory.id, number: "SO-102", buyerId: buyer.id, styleName: `Approved ${tag}`, quantity: 200, status: "in_production" },
  });
  const po = await db.purchaseOrder.create({ data: { factoryId: factory.id, number: "PO-101", fabric: "Denim", quantity: 10, millId: mill.id } });
  const lot = await db.lot.create({ data: { factoryId: factory.id, number: "LOT-101", saleOrderId: approved.id, targetQty: 200 } });
  return { factory, owner, supervisor, buyer, mill, draft, approved, po, lot };
}

/** Create a server-side session for the user and make it the "current" cookie. */
export async function signInAs(userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const s = await db.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86400000) } });
  jar.token = token;
  return s;
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod/v4";
import { actingUser, canApprove, checkPassword, endSession, getSession, hashPassword, revokeOtherSessions, type CurrentUser } from "@/lib/auth";
import { sendEmail } from "@/lib/email";
import { db, logEvent, nextNumber } from "@/lib/db";
import { fromMinor, sizesFromText, toMinor } from "@/lib/format";
import { handleInbound } from "@/lib/inbound";
import { draftMillPO, draftSaleOrder, draftVoicePO, engineNote, type Attachment, type MillInfo } from "@/lib/loom";
import { applyProduction, STAGES, type Stage } from "@/lib/production";
import { isBreachedPassword, passwordProblem, rateLimit } from "@/lib/security";
import { normalisePhone, sendWhatsAppText } from "@/lib/whatsapp";

// ------------------------------------------------------------------ input helpers
// Every field is read through these: trimmed, length-capped, numbers non-negative and bounded.

const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const optStr = (f: FormData, k: string, max = 200) => str(f, k, max) || null;
function optNum(f: FormData, k: string, max = 10_000_000): number | null {
  const v = str(f, k, 30);
  if (!v) return null;
  const n = Number(v.replace(/,/g, ""));
  if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
  if (n < 0) throw new Error(`${k} cannot be negative`);
  if (n > max) throw new Error(`${k} is too large`);
  return n;
}
const optDate = (f: FormData, k: string) => {
  const v = str(f, k, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const isoOrNull = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime()) ? new Date(s) : null);
const actor = (u: CurrentUser) => ({ id: u.id, name: u.name });
const millInfo = (m: { name: string; fabrics: string | null; defaultRateMinor: number | null }): MillInfo => ({
  name: m.name,
  fabrics: m.fabrics,
  defaultRate: fromMinor(m.defaultRateMinor),
});

// Uploads: allow-list checked against the file's magic bytes, not the browser-supplied type.
const MAX_UPLOAD = 8 * 1024 * 1024;
function sniffType(buf: Buffer): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

// ------------------------------------------------------------------ Sale orders

/** Order desk: buyer text and/or PO photo/PDF -> AI draft sale order. */
export async function createOrderFromInput(form: FormData) {
  const user = await actingUser();
  const text = str(form, "text", 20000);
  const file = form.get("file");
  let attachment: Attachment | undefined;
  let fileName = "";
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD) throw new Error("File must be under 8 MB.");
    const buf = Buffer.from(await file.arrayBuffer());
    const type = sniffType(buf);
    if (!type) throw new Error("Upload a PNG, JPG, WEBP or PDF file.");
    attachment = { mediaType: type, base64: buf.toString("base64") };
    fileName = file.name.replace(/[^\w.\- ]/g, "").slice(0, 80);
  }
  if (!text && !attachment) throw new Error("Paste the buyer message or attach a PO.");

  const buyers = await db.buyer.findMany({ where: { factoryId: user.factoryId }, select: { id: true, name: true } });
  const draft = await draftSaleOrder(user.factoryId, text, attachment, buyers.map((b) => b.name));
  const data = draft.data;
  const chosenBuyer = str(form, "buyerId", 40);
  const matched =
    buyers.find((b) => b.id === chosenBuyer) ??
    (data.buyerName ? buyers.find((b) => b.name.toLowerCase() === data.buyerName!.toLowerCase()) : undefined);

  const so = await db.saleOrder.create({
    data: {
      factoryId: user.factoryId,
      number: await nextNumber(user.factoryId, "so"),
      buyerId: matched?.id ?? null,
      buyerName: (matched?.name ?? data.buyerName)?.slice(0, 120) ?? null,
      styleName: data.styleName.slice(0, 120) || "Untitled style",
      garmentType: data.garmentType,
      fabric: data.fabric,
      color: data.color,
      quantity: Math.min(Math.max(0, Math.round(data.quantity || 0)), 10_000_000),
      sizes: JSON.stringify(data.sizes.filter((s) => s.qty > 0)),
      shipDate: isoOrNull(data.shipDate),
      unitPriceMinor: toMinor(data.unitPrice),
      currency: (data.currency || "INR").slice(0, 3).toUpperCase(),
      notes: data.notes,
      source: attachment ? "image" : "paste",
      rawInput: text || `(attachment: ${fileName})`,
      aiConfidence: Math.min(1, Math.max(0, data.confidence)),
      aiNotes: engineNote(draft),
    },
  });
  await logEvent(user.factoryId, actor(user), "so.drafted", so.number);
  redirect(`/app/orders/${so.id}`);
}

export async function createBlankOrder() {
  const user = await actingUser();
  const so = await db.saleOrder.create({
    data: { factoryId: user.factoryId, number: await nextNumber(user.factoryId, "so"), styleName: "New style", source: "manual" },
  });
  redirect(`/app/orders/${so.id}`);
}

async function ownOrder(factoryId: string, id: string) {
  const so = await db.saleOrder.findFirst({ where: { id: String(id).slice(0, 40), factoryId } });
  if (!so) throw new Error("Order not found");
  return so;
}

export async function updateOrder(id: string, form: FormData) {
  const user = await actingUser();
  const so = await ownOrder(user.factoryId, id);
  if (so.status !== "draft" && !canApprove(user)) throw new Error("Only owners/managers can edit approved orders.");
  if (so.status === "cancelled" || so.status === "dispatched") throw new Error("This order is closed.");
  const sizes = sizesFromText(str(form, "sizes", 500)).filter((s) => s.qty > 0 && s.qty <= 10_000_000).slice(0, 30);
  const buyerId = optStr(form, "buyerId", 40);
  const buyer = buyerId ? await db.buyer.findFirst({ where: { id: buyerId, factoryId: user.factoryId } }) : null;
  let quantity = Math.round(optNum(form, "quantity") ?? 0);
  if (!quantity && sizes.length) quantity = sizes.reduce((a, s) => a + s.qty, 0);
  await db.saleOrder.update({
    where: { id: so.id },
    data: {
      buyerId: buyer?.id ?? null,
      buyerName: buyer?.name ?? optStr(form, "buyerName", 120),
      styleName: str(form, "styleName", 120) || so.styleName,
      garmentType: optStr(form, "garmentType", 60),
      fabric: optStr(form, "fabric", 80),
      color: optStr(form, "color", 60),
      quantity,
      sizes: JSON.stringify(sizes),
      shipDate: optDate(form, "shipDate"),
      unitPriceMinor: toMinor(optNum(form, "unitPrice", 10_000_000)),
      currency: (str(form, "currency", 3) || "INR").toUpperCase(),
      notes: optStr(form, "notes", 2000),
    },
  });
  revalidatePath(`/app/orders/${so.id}`);
}

export async function approveOrder(id: string) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, id);
  if (!so.quantity) throw new Error("Set a quantity before approving.");
  // Atomic: only one request can move draft -> approved (no double approval / double message).
  const { count } = await db.saleOrder.updateMany({
    where: { id: so.id, factoryId: user.factoryId, status: "draft" },
    data: { status: "approved", approvedById: user.id, approvedAt: new Date() },
  });
  if (count === 0) return;
  await logEvent(user.factoryId, actor(user), "so.approved", so.number);
  const buyer = so.buyerId ? await db.buyer.findUnique({ where: { id: so.buyerId } }) : null;
  if (buyer?.phone && user.factory.waPhoneNumberId) {
    const ship = so.shipDate ? so.shipDate.toISOString().slice(0, 10) : "to be confirmed";
    const body = `Order confirmed ✅\n${so.number}: ${so.styleName}, ${so.quantity} pcs. Ship date ${ship}.`;
    const sent = await sendWhatsAppText(user.factory.waPhoneNumberId, buyer.phone, body);
    await db.message.create({
      data: { factoryId: user.factoryId, channel: "whatsapp", direction: "out", phone: buyer.phone, senderName: user.name, body: sent ? body : `[not sent] ${body}`, linkType: "saleOrder", linkId: so.id },
    });
  }
  revalidatePath(`/app/orders/${so.id}`);
}

export async function setOrderStatus(id: string, status: string) {
  const user = await actingUser("approver");
  if (!["cancelled", "dispatched"].includes(status)) throw new Error("Invalid status");
  const so = await ownOrder(user.factoryId, id);
  await db.saleOrder.update({ where: { id: so.id }, data: { status } });
  await logEvent(user.factoryId, actor(user), `so.${status}`, so.number);
  revalidatePath(`/app/orders/${so.id}`);
}

export async function deleteDraftOrder(id: string) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, id);
  const { count } = await db.saleOrder.deleteMany({ where: { id: so.id, factoryId: user.factoryId, status: "draft" } });
  if (!count) throw new Error("Only drafts can be deleted. Cancel approved orders instead.");
  await logEvent(user.factoryId, actor(user), "so.deleted", so.number);
  redirect("/app/orders");
}

/** Loom drafts the mill PO for an order. */
export async function draftPOForOrder(id: string) {
  const user = await actingUser();
  const so = await ownOrder(user.factoryId, id);
  const mills = await db.mill.findMany({ where: { factoryId: user.factoryId } });
  const draft = await draftMillPO(user.factoryId, so, mills.map(millInfo), user.factory.wastagePct);
  const data = draft.data;
  const mill = data.millName ? mills.find((m) => m.name.toLowerCase() === data.millName!.toLowerCase()) : undefined;
  const po = await db.purchaseOrder.create({
    data: {
      factoryId: user.factoryId,
      number: await nextNumber(user.factoryId, "po"),
      saleOrderId: so.id,
      millId: mill?.id ?? null,
      millName: (mill?.name ?? data.millName)?.slice(0, 120) ?? null,
      fabric: data.fabric.slice(0, 80) || "Fabric",
      color: data.color,
      gsm: data.gsm != null && data.gsm > 0 && data.gsm < 2000 ? data.gsm : null,
      quantity: Math.min(Math.max(0, data.quantity), 10_000_000),
      unit: data.unit,
      rateMinor: toMinor(data.rate),
      needBy: isoOrNull(data.needBy),
      source: "loom",
      aiNotes: engineNote(draft, data.reasoning),
    },
  });
  await logEvent(user.factoryId, actor(user), "po.drafted", `${po.number} for ${so.number}`);
  redirect(`/app/purchase-orders/${po.id}`);
}

/** Split an approved order into a production lot. */
export async function createLot(orderId: string, form: FormData) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, orderId);
  if (!["approved", "in_production"].includes(so.status)) throw new Error("Approve the order before starting production.");
  const existing = await db.lot.aggregate({ where: { saleOrderId: so.id }, _sum: { targetQty: true } });
  const remaining = so.quantity - (existing._sum.targetQty ?? 0);
  const qty = Math.min(remaining, Math.round(optNum(form, "qty") ?? remaining));
  if (qty <= 0) throw new Error("Nothing left to plan for this order.");
  const lot = await db.lot.create({
    data: { factoryId: user.factoryId, saleOrderId: so.id, number: await nextNumber(user.factoryId, "lot"), targetQty: qty },
  });
  await db.saleOrder.update({ where: { id: so.id }, data: { status: "in_production" } });
  await logEvent(user.factoryId, actor(user), "lot.created", `${lot.number} (${so.number})`);
  revalidatePath(`/app/orders/${so.id}`);
  revalidatePath("/app/floor");
}

// ------------------------------------------------------------------ Purchase orders

async function ownPO(factoryId: string, id: string) {
  const po = await db.purchaseOrder.findFirst({ where: { id: String(id).slice(0, 40), factoryId } });
  if (!po) throw new Error("Purchase order not found");
  return po;
}

export async function createBlankPO() {
  const user = await actingUser();
  const po = await db.purchaseOrder.create({
    data: { factoryId: user.factoryId, number: await nextNumber(user.factoryId, "po"), fabric: "Fabric", source: "manual" },
  });
  redirect(`/app/purchase-orders/${po.id}`);
}

export async function updatePO(id: string, form: FormData) {
  const user = await actingUser();
  const po = await ownPO(user.factoryId, id);
  if (po.status !== "draft" && !canApprove(user)) throw new Error("Only owners/managers can edit approved POs.");
  const millId = optStr(form, "millId", 40);
  const mill = millId ? await db.mill.findFirst({ where: { id: millId, factoryId: user.factoryId } }) : null;
  const soId = optStr(form, "saleOrderId", 40);
  const so = soId ? await db.saleOrder.findFirst({ where: { id: soId, factoryId: user.factoryId } }) : null;
  const unit = str(form, "unit", 3);
  const gsm = optNum(form, "gsm", 2000);
  await db.purchaseOrder.update({
    where: { id: po.id },
    data: {
      millId: mill?.id ?? null,
      millName: mill?.name ?? optStr(form, "millName", 120),
      saleOrderId: so?.id ?? null,
      fabric: str(form, "fabric", 80) || po.fabric,
      color: optStr(form, "color", 60),
      gsm: gsm != null ? Math.round(gsm) : null,
      quantity: optNum(form, "quantity") ?? 0,
      unit: ["m", "kg", "pcs"].includes(unit) ? unit : "m",
      rateMinor: toMinor(optNum(form, "rate", 1_000_000)),
      needBy: optDate(form, "needBy"),
      notes: optStr(form, "notes", 2000),
    },
  });
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function approvePO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  if (!po.quantity) throw new Error("Set a quantity before approving.");
  const { count } = await db.purchaseOrder.updateMany({
    where: { id: po.id, factoryId: user.factoryId, status: "draft" },
    data: { status: "approved", approvedById: user.id, approvedAt: new Date() },
  });
  if (count) await logEvent(user.factoryId, actor(user), "po.approved", po.number);
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

/** Send an approved PO to the mill on WhatsApp (or mark as sent if WhatsApp is not connected). */
export async function sendPO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  // Claim the transition first so a double click cannot send twice.
  const { count } = await db.purchaseOrder.updateMany({ where: { id: po.id, factoryId: user.factoryId, status: "approved" }, data: { status: "sent" } });
  if (!count) throw new Error("Approve the PO first.");
  const mill = po.millId ? await db.mill.findUnique({ where: { id: po.millId } }) : null;
  const rate = fromMinor(po.rateMinor);
  const body = [
    `Purchase order ${po.number} from ${user.factory.name}`,
    `${po.fabric}${po.color ? `, ${po.color}` : ""}${po.gsm ? `, ${po.gsm} GSM` : ""}`,
    `Qty: ${po.quantity} ${po.unit}${rate != null ? ` @ ₹${rate}/${po.unit}` : ""}`,
    po.needBy ? `Need by: ${po.needBy.toISOString().slice(0, 10)}` : null,
    "Please confirm. Thank you.",
  ].filter(Boolean).join("\n");
  let sent = false;
  if (mill?.phone && user.factory.waPhoneNumberId) sent = await sendWhatsAppText(user.factory.waPhoneNumberId, mill.phone, body);
  if (mill?.phone) {
    await db.message.create({
      data: { factoryId: user.factoryId, channel: "whatsapp", direction: "out", phone: mill.phone, senderName: user.name, body: sent ? body : `[not sent – WhatsApp not connected] ${body}`, linkType: "purchaseOrder", linkId: po.id },
    });
  }
  await logEvent(user.factoryId, actor(user), "po.sent", `${po.number}${sent ? " via WhatsApp" : ""}`);
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function setPOStatus(id: string, status: string) {
  const user = await actingUser("approver");
  if (!["received", "cancelled"].includes(status)) throw new Error("Invalid status");
  const po = await ownPO(user.factoryId, id);
  await db.purchaseOrder.update({ where: { id: po.id }, data: { status } });
  await logEvent(user.factoryId, actor(user), `po.${status}`, po.number);
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function deleteDraftPO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  const { count } = await db.purchaseOrder.deleteMany({ where: { id: po.id, factoryId: user.factoryId, status: "draft" } });
  if (!count) throw new Error("Only drafts can be deleted.");
  await logEvent(user.factoryId, actor(user), "po.deleted", po.number);
  redirect("/app/purchase-orders");
}

/** Voice order: transcript -> AI draft mill PO. */
export async function createPOFromVoice(form: FormData) {
  const user = await actingUser();
  const transcript = str(form, "transcript", 8000);
  if (!transcript) throw new Error("Record or type the purchase note first.");
  const [mills, open] = await Promise.all([
    db.mill.findMany({ where: { factoryId: user.factoryId } }),
    db.saleOrder.findMany({ where: { factoryId: user.factoryId, status: { in: ["draft", "approved", "in_production"] } }, select: { id: true, number: true, styleName: true }, take: 100 }),
  ]);
  const draft = await draftVoicePO(user.factoryId, transcript, mills.map(millInfo), open.map((o) => `${o.number} (${o.styleName})`));
  const data = draft.data;
  const mill = data.millName ? mills.find((m) => m.name.toLowerCase() === data.millName!.toLowerCase()) : undefined;
  const so = data.linkedOrderNumber ? open.find((o) => o.number === data.linkedOrderNumber!.toUpperCase()) : undefined;
  const po = await db.purchaseOrder.create({
    data: {
      factoryId: user.factoryId,
      number: await nextNumber(user.factoryId, "po"),
      millId: mill?.id ?? null,
      millName: (mill?.name ?? data.millName)?.slice(0, 120) ?? null,
      saleOrderId: so?.id ?? null,
      fabric: data.fabric.slice(0, 80) || "Fabric",
      color: data.color,
      gsm: data.gsm != null && data.gsm > 0 && data.gsm < 2000 ? data.gsm : null,
      quantity: Math.min(Math.max(0, data.quantity), 10_000_000),
      unit: data.unit,
      rateMinor: toMinor(data.rate),
      needBy: isoOrNull(data.needBy),
      source: "voice",
      rawInput: transcript,
      aiNotes: engineNote(draft, data.reasoning),
    },
  });
  await logEvent(user.factoryId, actor(user), "po.drafted", `${po.number} from voice`);
  redirect(`/app/purchase-orders/${po.id}`);
}

// ------------------------------------------------------------------ Shop floor

export async function recordProduction(lotId: string, form: FormData) {
  const user = await actingUser();
  const stage = str(form, "stage", 20) as Stage;
  if (!STAGES.includes(stage)) throw new Error("Pick a stage");
  const qty = Math.round(optNum(form, "qty", 100_000) ?? 0);
  if (qty <= 0) throw new Error("Enter pieces completed");
  const r = await applyProduction({ factoryId: user.factoryId, lotId: String(lotId).slice(0, 40), stage, qty, byName: user.name, source: "app" });
  if (!r.ok) throw new Error(r.error);
  revalidatePath("/app/floor");
}

export async function dispatchLot(lotId: string) {
  const user = await actingUser("approver");
  const lot = await db.lot.findFirst({ where: { id: String(lotId).slice(0, 40), factoryId: user.factoryId } });
  if (!lot) throw new Error("Lot not found");
  if (lot.packed < lot.targetQty) throw new Error("Pack the whole lot before dispatch.");
  await db.lot.update({ where: { id: lot.id }, data: { stage: "dispatched" } });
  const open = await db.lot.count({ where: { saleOrderId: lot.saleOrderId, stage: { not: "dispatched" } } });
  if (open === 0) await db.saleOrder.update({ where: { id: lot.saleOrderId }, data: { status: "dispatched" } });
  await logEvent(user.factoryId, actor(user), "lot.dispatched", lot.number);
  revalidatePath("/app/floor");
}

// ------------------------------------------------------------------ Masters

export async function saveBuyer(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 120);
  if (!name) throw new Error("Name is required");
  const data = { name, phone: normalisePhone(str(form, "phone", 20)), email: optStr(form, "email", 254), gstin: optStr(form, "gstin", 15), notes: optStr(form, "notes", 2000) };
  const id = optStr(form, "id", 40);
  if (id) await db.buyer.updateMany({ where: { id, factoryId: user.factoryId }, data });
  else await db.buyer.create({ data: { ...data, factoryId: user.factoryId } });
  revalidatePath("/app/buyers");
}

export async function deleteBuyer(id: string) {
  const user = await actingUser("approver");
  const { count } = await db.buyer.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId } });
  if (count) await logEvent(user.factoryId, actor(user), "buyer.deleted", id);
  revalidatePath("/app/buyers");
}

export async function saveMill(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 120);
  if (!name) throw new Error("Name is required");
  const data = {
    name,
    phone: normalisePhone(str(form, "phone", 20)),
    email: optStr(form, "email", 254),
    fabrics: optStr(form, "fabrics", 300),
    defaultRateMinor: toMinor(optNum(form, "defaultRate", 1_000_000)),
  };
  const id = optStr(form, "id", 40);
  if (id) await db.mill.updateMany({ where: { id, factoryId: user.factoryId }, data });
  else await db.mill.create({ data: { ...data, factoryId: user.factoryId } });
  revalidatePath("/app/mills");
}

export async function deleteMill(id: string) {
  const user = await actingUser("approver");
  const { count } = await db.mill.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId } });
  if (count) await logEvent(user.factoryId, actor(user), "mill.deleted", id);
  revalidatePath("/app/mills");
}

// ------------------------------------------------------------------ Settings & team

export async function saveFactory(form: FormData) {
  const user = await actingUser("approver");
  const wa = optStr(form, "waPhoneNumberId", 30);
  if (wa && !/^\d{5,30}$/.test(wa)) throw new Error("The phone number ID is digits only.");
  if (wa) {
    const clash = await db.factory.findFirst({ where: { waPhoneNumberId: wa, NOT: { id: user.factoryId } } });
    if (clash) throw new Error("That WhatsApp number is connected to another workspace.");
  }
  await db.factory.update({
    where: { id: user.factoryId },
    data: {
      name: str(form, "name", 120) || user.factory.name,
      city: optStr(form, "city", 80),
      gstin: optStr(form, "gstin", 15),
      waPhoneNumberId: wa,
      wastagePct: optNum(form, "wastagePct", 50) ?? 5,
    },
  });
  await logEvent(user.factoryId, actor(user), "factory.updated", wa ? "WhatsApp number linked" : undefined);
  revalidatePath("/app/settings");
}

const MemberSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.email().max(254),
  role: z.enum(["manager", "supervisor"]), // never "owner": role is allow-listed
});

async function checkNewPassword(pw: string) {
  const problem = passwordProblem(pw);
  if (problem) throw new Error(problem);
  if (await isBreachedPassword(pw)) throw new Error("That password appears in a known data breach. Choose another.");
}

export async function addMember(form: FormData) {
  const user = await actingUser("owner");
  const d = MemberSchema.parse({ name: str(form, "name", 80), email: str(form, "email", 254).toLowerCase(), role: str(form, "role", 20) });
  const password = String(form.get("password") ?? "");
  await checkNewPassword(password);
  if (await db.user.findUnique({ where: { email: d.email } })) throw new Error("That email cannot be added. Use a different address.");
  await db.user.create({
    data: { factoryId: user.factoryId, name: d.name, email: d.email, role: d.role, phone: normalisePhone(str(form, "phone", 20)), passwordHash: await hashPassword(password) },
  });
  await logEvent(user.factoryId, actor(user), "team.added", `${d.name} (${d.role})`);
  revalidatePath("/app/settings");
}

export async function removeMember(id: string) {
  const user = await actingUser("owner");
  if (id === user.id) throw new Error("You cannot remove yourself.");
  // Deleting the user cascades to their sessions, so they are signed out everywhere immediately.
  const { count } = await db.user.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId, NOT: { role: "owner" } } });
  if (count) await logEvent(user.factoryId, actor(user), "team.removed", id);
  revalidatePath("/app/settings");
}

/** Owner sets a new temporary password for a member (account recovery without email) and signs them out everywhere. */
export async function resetMemberPassword(id: string, form: FormData) {
  const user = await actingUser("owner");
  const member = await db.user.findFirst({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId, NOT: { role: "owner" } } });
  if (!member) throw new Error("Member not found");
  const password = String(form.get("password") ?? "");
  await checkNewPassword(password);
  await db.user.update({ where: { id: member.id }, data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
  await revokeOtherSessions(member.id);
  await logEvent(user.factoryId, actor(user), "team.password_reset", member.name);
  revalidatePath("/app/settings");
}

export async function updateProfile(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 80);
  if (name.length < 2) throw new Error("Enter your name");
  await db.user.update({ where: { id: user.id }, data: { name, phone: normalisePhone(str(form, "phone", 20)) } });
  await logEvent(user.factoryId, actor(user), "profile.updated");
  revalidatePath("/app/settings");
}

/** Change password: re-authenticate with the current one, then revoke every other session. */
export async function changePassword(form: FormData) {
  const session = await getSession();
  if (!session) redirect("/login");
  const user = session.user;
  const limit = await rateLimit(`pwchange:${user.id}`, 5, 15 * 60);
  if (!limit.ok) throw new Error("Too many attempts. Try again later.");
  if (!(await checkPassword(String(form.get("current") ?? ""), user.passwordHash))) {
    await logEvent(user.factoryId, actor(user), "auth.password_change", "wrong current password", "fail");
    throw new Error("Current password is incorrect.");
  }
  const next = String(form.get("next") ?? "");
  await checkNewPassword(next);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() } });
  await revokeOtherSessions(user.id, session.sessionId);
  await logEvent(user.factoryId, actor(user), "auth.password_change", "other sessions revoked");
  await sendEmail({
    to: user.email,
    subject: "Your password was changed",
    lines: [`Hello ${user.name},`, "The password for your account was just changed and your other devices were signed out.", "If this was not you, contact the workspace owner straight away."],
  });
  revalidatePath("/app/settings");
}

export async function revokeSession(id: string) {
  const user = await actingUser();
  await db.session.updateMany({ where: { id: String(id).slice(0, 40), userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await logEvent(user.factoryId, actor(user), "auth.session_revoked");
  revalidatePath("/app/settings");
}

/** Owner permanently deletes the workspace and all its data (re-authentication + typed confirmation). */
export async function deleteWorkspace(form: FormData) {
  const user = await actingUser("owner");
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) throw new Error("Password is incorrect.");
  if (str(form, "confirm", 120) !== user.factory.name) throw new Error("Type the factory name exactly to confirm.");
  // Cascades to users, sessions, orders, POs, lots, messages and audit events.
  await db.factory.delete({ where: { id: user.factoryId } });
  await db.securityLog.create({ data: { action: "workspace.deleted", detail: `factory ${user.factoryId}` } });
  await endSession();
  redirect("/login");
}

/** A non-owner leaves the workspace and deletes their own account. */
export async function deleteMyAccount(form: FormData) {
  const user = await actingUser();
  if (user.role === "owner") throw new Error("Owners delete the whole workspace instead.");
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) throw new Error("Password is incorrect.");
  await logEvent(user.factoryId, actor(user), "account.deleted", user.name);
  await db.user.delete({ where: { id: user.id } });
  await endSession();
  redirect("/login");
}

// ------------------------------------------------------------------ WhatsApp simulator

export async function simulateInbound(form: FormData) {
  const user = await actingUser("approver");
  const body = str(form, "body", 4000);
  const phone = normalisePhone(str(form, "phone", 20));
  if (!body || !phone) throw new Error("Enter a phone number and a message.");
  await handleInbound({ factoryId: user.factoryId, phone, senderName: optStr(form, "name", 80), body, channel: "simulator" });
  revalidatePath("/app/inbox");
  // Land on the conversation so the result is visible straight away.
  redirect(`/app/inbox?c=${phone}`);
}

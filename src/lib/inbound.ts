import "server-only";
import { db, logEvent, nextNumber } from "./db";
import { toMinor } from "./format";
import { classifyInbound, draftSaleOrder, engineNote } from "./loom";
import { applyProduction } from "./production";
import { rateLimit } from "./security";
import { normalisePhone, sendWhatsAppText } from "./whatsapp";

export type InboundMessage = {
  factoryId: string;
  phone: string;
  senderName?: string | null;
  body: string;
  channel: "whatsapp" | "simulator";
  waId?: string;
  phoneNumberId?: string | null;
};

// Replies are fixed text written by us, never model output, so a crafted message
// cannot make the factory's WhatsApp number say something it shouldn't.
const REPLY = {
  new_order: "Thank you! We have received your order and our team is reviewing it. We will confirm shortly.",
  other: "Thanks for your message. Our team will get back to you.",
  throttled: "We have received many messages from this number. Our team will reply shortly.",
  notSupervisor: "Only registered supervisors can post production updates. Ask the owner to add your number in Settings → Team.",
} as const;

/**
 * One pipeline for every inbound chat message (real WhatsApp webhook or the in-app
 * simulator): classify -> act (draft order / production update / status answer) -> reply.
 * Orders are only ever created as drafts.
 */
export async function handleInbound(msg: InboundMessage) {
  const phone = normalisePhone(msg.phone) ?? msg.phone.replace(/\D/g, "").slice(0, 15);
  const body = msg.body.slice(0, 4000);
  if (msg.waId) {
    const dupe = await db.message.findUnique({ where: { waId: msg.waId } });
    if (dupe) return { intent: dupe.intent, reply: null, duplicate: true };
  }

  const [user, buyer, openLots] = await Promise.all([
    db.user.findFirst({ where: { factoryId: msg.factoryId, phone } }),
    db.buyer.findFirst({ where: { factoryId: msg.factoryId, phone } }),
    db.lot.findMany({ where: { factoryId: msg.factoryId, stage: { not: "dispatched" } }, select: { number: true }, take: 100 }),
  ]);
  const role = user ? "supervisor" : buyer ? "buyer" : "unknown";
  const senderName = (user?.name ?? buyer?.name ?? msg.senderName ?? null)?.slice(0, 80) ?? null;

  // Spam / cost protection: at most 40 messages per number per hour go to the AI.
  const throttle = await rateLimit(`inbound:${msg.factoryId}:${phone}`, 40, 3600);
  if (!throttle.ok) {
    await db.message.create({ data: { factoryId: msg.factoryId, channel: msg.channel, direction: "in", phone, senderName, body, intent: "throttled", waId: msg.waId } });
    return { intent: "throttled", reply: null };
  }

  const { data: intent } = await classifyInbound(msg.factoryId, body, role, openLots.map((l) => l.number));
  const inbound = await db.message.create({
    data: { factoryId: msg.factoryId, channel: msg.channel, direction: "in", phone, senderName, body, intent: intent.intent, waId: msg.waId },
  });

  let reply: string = REPLY.other;
  let linkType: string | null = null;
  let linkId: string | null = null;

  if (intent.intent === "production_update" && !user) {
    reply = REPLY.notSupervisor;
  } else if (intent.intent === "production_update" && intent.lotNumber && intent.stage && intent.qty) {
    const r = await applyProduction({
      factoryId: msg.factoryId,
      lotNumber: intent.lotNumber,
      stage: intent.stage,
      qty: intent.qty,
      byName: user!.name,
      source: "whatsapp",
      note: body,
    });
    if (r.ok) {
      linkType = "lot";
      linkId = r.lot.id;
      reply = `✅ ${r.lot.number}: +${r.added} ${intent.stage}. Now cut ${r.lot.cut} · stitched ${r.lot.stitched} · finished ${r.lot.finished} · packed ${r.lot.packed} / ${r.lot.targetQty}.${r.capped ? " (capped at lot target)" : ""}`;
    } else {
      reply = `⚠️ ${r.error}. Please send like: "${openLots[0]?.number ?? "LOT-101"} stitching 120".`;
    }
  } else if (intent.intent === "new_order" && role !== "supervisor") {
    const buyers = await db.buyer.findMany({ where: { factoryId: msg.factoryId }, select: { name: true } });
    const draft = await draftSaleOrder(msg.factoryId, body, undefined, buyers.map((b) => b.name));
    const data = draft.data;
    let buyerId = buyer?.id ?? null;
    if (!buyerId) {
      const created = await db.buyer.create({
        data: { factoryId: msg.factoryId, name: (data.buyerName || senderName || `WhatsApp +${phone}`).slice(0, 120), phone },
      });
      buyerId = created.id;
    }
    const so = await db.saleOrder.create({
      data: {
        factoryId: msg.factoryId,
        number: await nextNumber(msg.factoryId, "so"),
        buyerId,
        buyerName: (data.buyerName || buyer?.name || senderName)?.slice(0, 120) ?? null,
        styleName: data.styleName.slice(0, 120) || "Untitled style",
        garmentType: data.garmentType,
        fabric: data.fabric,
        color: data.color,
        quantity: Math.min(Math.max(0, Math.round(data.quantity)), 10_000_000),
        sizes: JSON.stringify(data.sizes.filter((s) => s.qty > 0)),
        shipDate: data.shipDate && /^\d{4}-\d{2}-\d{2}$/.test(data.shipDate) ? new Date(data.shipDate) : null,
        unitPriceMinor: toMinor(data.unitPrice),
        currency: (data.currency || "INR").slice(0, 3).toUpperCase(),
        notes: data.notes,
        source: "whatsapp",
        rawInput: body,
        aiConfidence: data.confidence,
        aiNotes: engineNote(draft),
      },
    });
    linkType = "saleOrder";
    linkId = so.id;
    await logEvent(msg.factoryId, senderName, "so.drafted", `${so.number} from WhatsApp`);
    reply = `${REPLY.new_order}\nRef: ${so.number}`;
  } else if (intent.intent === "status_query") {
    reply = await statusReply(msg.factoryId, intent.orderNumber, intent.lotNumber, buyer?.id ?? null, !!user);
  }

  await db.message.update({ where: { id: inbound.id }, data: { linkType, linkId } });
  await db.message.create({
    data: { factoryId: msg.factoryId, channel: msg.channel, direction: "out", phone, senderName: "Auto-reply", body: reply, intent: intent.intent, linkType, linkId },
  });
  if (msg.channel === "whatsapp" && msg.phoneNumberId) await sendWhatsAppText(msg.phoneNumberId, phone, reply);

  return { intent: intent.intent, reply, linkType, linkId };
}

async function statusReply(factoryId: string, orderNumber: string | null, lotNumber: string | null, buyerId: string | null, internal: boolean) {
  if (lotNumber) {
    const lot = await db.lot.findFirst({ where: { factoryId, number: lotNumber.toUpperCase().slice(0, 20) }, include: { saleOrder: true } });
    if (lot && (internal || lot.saleOrder.buyerId === buyerId)) {
      return `${lot.number} (${lot.saleOrder.styleName}): ${lot.stage}. Packed ${lot.packed}/${lot.targetQty}.`;
    }
  }
  if (orderNumber) {
    const so = await db.saleOrder.findFirst({ where: { factoryId, number: orderNumber.toUpperCase().slice(0, 20) }, include: { lots: true } });
    // Buyers only see their own orders.
    if (so && (internal || so.buyerId === buyerId)) {
      const packed = so.lots.reduce((a, l) => a + l.packed, 0);
      const ship = so.shipDate ? so.shipDate.toISOString().slice(0, 10) : "TBC";
      return `${so.number} ${so.styleName}: ${so.status.replace("_", " ")}. Packed ${packed}/${so.quantity}. Ship date ${ship}.`;
    }
  }
  return "I could not find that order. Please share the SO number (e.g. SO-101).";
}

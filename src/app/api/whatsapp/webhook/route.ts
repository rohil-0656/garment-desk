import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { handleInbound } from "@/lib/inbound";
import { sendWhatsAppText, verifySignature } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Meta calls GET once to verify the webhook URL.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === expected) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

type WaMessage = {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  button?: { text: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
};
type WaChange = {
  value?: {
    metadata?: { phone_number_id?: string };
    contacts?: { wa_id: string; profile?: { name?: string } }[];
    messages?: WaMessage[];
  };
};

export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return new NextResponse("Too large", { status: 413 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Too large", { status: 413 });
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let payload: { entry?: { changes?: WaChange[] }[] };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      const phoneNumberId = v?.metadata?.phone_number_id;
      if (!v?.messages?.length || !phoneNumberId) continue; // delivery status callbacks etc.
      const factory = await db.factory.findUnique({ where: { waPhoneNumberId: phoneNumberId } });
      if (!factory) {
        console.warn("[whatsapp] no factory for phone_number_id", phoneNumberId);
        continue;
      }
      for (const m of v.messages) {
        const name = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null;
        const body = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
        if (!body) {
          // Voice notes and images need a media pipeline (see DEPLOYMENT.md). Ask for text for now.
          await sendWhatsAppText(
            phoneNumberId,
            m.from,
            "Thanks! Please send this as a text message, or upload the PO photo in the app.",
          );
          continue;
        }
        try {
          await handleInbound({ factoryId: factory.id, phone: m.from, senderName: name, body, channel: "whatsapp", waId: m.id, phoneNumberId });
        } catch (err) {
          console.error("[whatsapp] handler failed", err);
        }
      }
    }
  }
  // Always answer 200 so Meta does not keep retrying.
  return NextResponse.json({ ok: true });
}

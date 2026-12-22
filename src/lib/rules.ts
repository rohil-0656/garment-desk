/**
 * Offline rules: deterministic fallbacks used when no AI key is configured
 * or the AI call fails. They are intentionally conservative and always
 * produce a draft that a person must review.
 */
import type { InboundIntent, MillPODraft, RiskInput, RiskReview, SaleOrderDraft } from "./loom";

const GARMENTS: [RegExp, string][] = [
  [/\b(t-?shirts?|tees?|polos?)\b/i, "t-shirt"],
  [/\bhood(ie|ies|y)\b|sweatshirts?/i, "hoodie"],
  [/\bshirts?\b/i, "shirt"],
  [/\bjeans\b|\bdenim pants?\b/i, "jeans"],
  [/\b(trousers?|pants|chinos?)\b/i, "trouser"],
  [/\bkurt(a|i|as|is)\b/i, "kurta"],
  [/\bdress(es)?\b|\bgowns?\b/i, "dress"],
  [/\bjackets?\b|\bblazers?\b/i, "jacket"],
  [/\bshorts\b/i, "shorts"],
  [/\bskirts?\b/i, "skirt"],
  [/\b(leggings?|joggers?|track ?pants?)\b/i, "joggers"],
];

/** Consumption per piece: [amount, unit]. Woven in metres, knits in kg. */
export const CONSUMPTION: Record<string, [number, "m" | "kg"]> = {
  shirt: [1.6, "m"],
  "t-shirt": [0.22, "kg"],
  hoodie: [0.6, "kg"],
  joggers: [0.4, "kg"],
  jeans: [1.4, "m"],
  trouser: [1.3, "m"],
  kurta: [2.4, "m"],
  dress: [2.5, "m"],
  jacket: [2.0, "m"],
  shorts: [0.8, "m"],
  skirt: [1.2, "m"],
};

const COLORS = ["indigo", "navy", "black", "white", "off-white", "ecru", "grey", "gray", "red", "maroon", "blue", "sky blue", "olive", "khaki", "beige", "green", "pink", "yellow", "mustard", "brown", "charcoal", "cream"];
const FABRICS = ["denim", "chambray", "poplin", "oxford", "twill", "linen", "rayon", "viscose", "jersey", "pique", "fleece", "french terry", "terry", "lycra", "cotton", "polyester", "georgette", "crepe", "satin", "corduroy", "canvas", "rib"];
// Letter sizes may omit the separator ("S 80"); numeric waist sizes need one ("32:120", "34-80").
const SIZE_RE = /\b(?:(XXS|XS|S|M|L|XL|XXL|2XL|XXXL|3XL|4XL)\s*[-:=x×]?\s*|(2[2-9]|3\d|4\d|5[0-6])\s*[-:=]\s*)(\d{1,6})\b/gi;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function num(s: string) {
  return Number(s.replace(/,/g, ""));
}

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function parseDate(text: string, now = new Date()): string | null {
  let m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return iso(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s*(20\d{2}))?/i);
  if (!m) {
    const r = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?/i);
    if (r) m = [r[0], r[2], r[1], r[3]] as unknown as RegExpMatchArray;
  }
  if (m) {
    const day = +m[1];
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    let year = m[3] ? +m[3] : now.getUTCFullYear();
    let d = new Date(Date.UTC(year, mon, day));
    if (!m[3] && d.getTime() < now.getTime() - 86400000) d = new Date(Date.UTC(++year, mon, day));
    return iso(d);
  }
  m = text.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/);
  if (m && +m[2] <= 12) {
    let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getUTCFullYear();
    let d = new Date(Date.UTC(year, +m[2] - 1, +m[1]));
    if (!m[3] && d.getTime() < now.getTime()) d = new Date(Date.UTC(++year, +m[2] - 1, +m[1]));
    return iso(d);
  }
  return null;
}

function findGarment(text: string) {
  for (const [re, g] of GARMENTS) if (re.test(text)) return g;
  return null;
}
function findWord(text: string, list: string[]) {
  const t = text.toLowerCase();
  return list.find((w) => new RegExp(`\\b${w}\\b`).test(t)) ?? null;
}
function cap(s: string | null) {
  return s ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}

export function parseSaleOrder(text: string): SaleOrderDraft {
  const t = text || "";
  const garment = findGarment(t);
  const color = findWord(t, COLORS);
  const fabric = findWord(t, FABRICS);

  const sizes: { size: string; qty: number }[] = [];
  for (const m of t.matchAll(SIZE_RE)) {
    const size = (m[1] ?? m[2]).toUpperCase();
    const qty = num(m[3]);
    if (qty <= 0) continue;
    if (!sizes.some((s) => s.size === size)) sizes.push({ size, qty });
  }
  const qtyMatch = t.match(/(\d[\d,]*)\s*(pcs|pieces|pc|nos|units|qty|garments)\b/i) ?? t.match(/\bqty[:\s]*(\d[\d,]*)/i);
  let quantity = qtyMatch ? num(qtyMatch[1]) : 0;
  const sizeSum = sizes.reduce((a, s) => a + s.qty, 0);
  if (sizes.length && (!quantity || Math.abs(sizeSum - quantity) > 0)) {
    if (!quantity) quantity = sizeSum;
  }
  const priceMatch = t.match(/(?:@|rs\.?|inr|₹|price|rate)\s*:?\s*(\d[\d,]*(?:\.\d+)?)/i);
  const currency = /\$|usd/i.test(t) ? "USD" : /€|eur/i.test(t) ? "EUR" : "INR";
  const buyerMatch = t.match(/(?:from|buyer|for|customer)[:\s]+([A-Z][\w&.' -]{2,40}?)(?=[,.\n]|$)/);
  const shipDate = parseDate(t);

  const styleName = cap([color, garment].filter(Boolean).join(" ")) || "Untitled style";
  const missing: string[] = [];
  if (!quantity) missing.push("quantity");
  if (!shipDate) missing.push("ship date");
  if (!garment) missing.push("garment type");
  if (!priceMatch) missing.push("unit price");
  if (sizes.length && sizeSum !== quantity) missing.push("size breakdown does not add up to quantity");

  return {
    buyerName: buyerMatch ? buyerMatch[1].trim() : null,
    styleName,
    garmentType: garment,
    fabric: cap(fabric),
    color: cap(color),
    quantity,
    sizes,
    shipDate,
    unitPrice: priceMatch ? num(priceMatch[1]) : null,
    currency,
    notes: null,
    confidence: Math.max(0.2, 1 - missing.length * 0.18),
    missing,
  };
}

type MillInfo = { name: string; fabrics: string | null; defaultRate: number | null };

function pickMill(fabric: string | null, mills: MillInfo[]) {
  if (!mills.length) return null;
  const f = (fabric ?? "").toLowerCase();
  // Only pick a mill that lists this fabric (or the only mill); otherwise leave it for a person to choose.
  return mills.find((m) => f && (m.fabrics ?? "").toLowerCase().includes(f)) ?? (mills.length === 1 ? mills[0] : null);
}

export function millPOFromOrder(
  order: { number: string; garmentType: string | null; fabric: string | null; color: string | null; quantity: number; shipDate: Date | null },
  mills: MillInfo[],
  wastagePct: number,
): MillPODraft {
  const g = order.garmentType?.toLowerCase() ?? "";
  const [per, unit] = CONSUMPTION[g] ?? [1.5, "m"];
  const quantity = Math.ceil(order.quantity * per * (1 + wastagePct / 100));
  const mill = pickMill(order.fabric, mills);
  const needBy = order.shipDate ? iso(new Date(order.shipDate.getTime() - 21 * 86400000)) : null;
  return {
    millName: mill?.name ?? null,
    fabric: order.fabric ?? (unit === "kg" ? "Cotton jersey" : "Cotton woven"),
    color: order.color,
    gsm: null,
    quantity,
    unit,
    rate: mill?.defaultRate ?? null,
    needBy,
    linkedOrderNumber: order.number,
    reasoning: `${order.quantity} pcs × ${per} ${unit}/pc (${g || "default"} consumption) + ${wastagePct}% wastage = ${quantity} ${unit}.`,
  };
}

export function parseVoicePO(transcript: string, mills: MillInfo[]): MillPODraft {
  const t = transcript || "";
  const qm = t.match(/(\d[\d,]*(?:\.\d+)?)\s*(meters?|metres?|mtrs?|m\b|kgs?|kilo|kilograms?|pcs|pieces)/i);
  const unit: "m" | "kg" | "pcs" = qm ? (/k/i.test(qm[2]) ? "kg" : /pc|piece/i.test(qm[2]) ? "pcs" : "m") : "m";
  const fabric = findWord(t, FABRICS);
  const lower = t.toLowerCase();
  const mill = mills.find((m) => lower.includes(m.name.toLowerCase().split(" ")[0])) ?? pickMill(fabric, mills);
  const rate = t.match(/(?:rate|@|rs\.?|₹|rupees?)\s*(\d[\d,]*(?:\.\d+)?)/i);
  const gsm = t.match(/(\d{2,3})\s*gsm/i);
  const so = t.match(/\bSO[-\s]?(\d+)\b/i);
  return {
    millName: mill?.name ?? null,
    fabric: cap(fabric) ?? "Fabric (check)",
    color: cap(findWord(t, COLORS)),
    gsm: gsm ? +gsm[1] : null,
    quantity: qm ? num(qm[1]) : 0,
    unit,
    rate: rate ? num(rate[1]) : mill?.defaultRate ?? null,
    needBy: parseDate(t),
    linkedOrderNumber: so ? `SO-${so[1]}` : null,
    reasoning: "Parsed from the transcript with offline rules. Check quantity, mill and rate.",
  };
}

export function classifyInbound(body: string, role: "supervisor" | "buyer" | "unknown"): InboundIntent {
  const t = body || "";
  const lot = t.match(/\bLOT[-\s#]?(\d+)\b/i);
  const so = t.match(/\bSO[-\s#]?(\d+)\b/i);
  const stage = /cut/i.test(t)
    ? "cutting"
    : /stitch|sew|silai/i.test(t)
      ? "stitching"
      : /finish|iron|press|check/i.test(t)
        ? "finishing"
        : /pack/i.test(t)
          ? "packing"
          : null;
  const qty = t.replace(/\bLOT[-\s#]?\d+\b/i, "").match(/(\d[\d,]*)/);

  if (lot && stage && qty) {
    return { intent: "production_update", lotNumber: `LOT-${lot[1]}`, orderNumber: null, stage, qty: num(qty[1]) };
  }
  if (/status|update\??|kab|when|where/i.test(t) && (so || lot)) {
    return { intent: "status_query", lotNumber: lot ? `LOT-${lot[1]}` : null, orderNumber: so ? `SO-${so[1]}` : null, stage: null, qty: null };
  }
  if (role !== "supervisor" && (findGarment(t) || /order|po\b|pcs|pieces/i.test(t))) {
    return { intent: "new_order", lotNumber: null, orderNumber: null, stage: null, qty: null };
  }
  return { intent: "other", lotNumber: null, orderNumber: null, stage: null, qty: null };
}

export function reviewRisks(input: RiskInput): RiskReview {
  const now = Date.now();
  const risks: RiskReview["risks"] = [];
  for (const o of input.orders) {
    if (!o.shipDate) {
      risks.push({ ref: o.number, level: "low", reason: "No ship date set.", action: "Confirm the ship date with the buyer." });
      continue;
    }
    const days = Math.round((new Date(o.shipDate).getTime() - now) / 86400000);
    const pct = o.qty ? o.produced / o.qty : 0;
    if (days < 0 && pct < 1) {
      risks.push({ ref: o.number, level: "high", reason: `Ship date passed ${-days} day(s) ago with ${Math.round(pct * 100)}% packed.`, action: "Agree a revised date with the buyer today." });
    } else if (o.status === "draft" && days < 30) {
      risks.push({ ref: o.number, level: days < 14 ? "high" : "medium", reason: `Still a draft and ships in ${days} days.`, action: "Review and approve, or reject the order." });
    } else if (days <= 10 && pct < 0.6) {
      risks.push({ ref: o.number, level: "high", reason: `${Math.round(pct * 100)}% packed with ${days} days left.`, action: "Add an extra shift or split the lot to another line." });
    } else if (o.status === "approved" && o.fabricPOs === "none" && days < 40) {
      // Approved but not in production yet and no fabric ordered.
      risks.push({ ref: o.number, level: days < 25 ? "high" : "medium", reason: `No fabric PO and ships in ${days} days.`, action: "Draft and approve the mill PO now." });
    } else if (days <= 21 && pct < 0.3) {
      risks.push({ ref: o.number, level: "medium", reason: `${Math.round(pct * 100)}% packed with ${days} days left.`, action: "Check cutting and stitching capacity this week." });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  risks.sort((a, b) => order[a.level] - order[b.level]);
  const highs = risks.filter((r) => r.level === "high").length;
  return {
    summary: risks.length ? `${risks.length} order(s) need attention, ${highs} high risk.` : "No delivery risks found in open orders.",
    risks: risks.slice(0, 10),
  };
}

// ---------------------------------------------------------------- Hindi number words

const HI_UNITS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6, saat: 7, aath: 8, ath: 8, nau: 9,
  das: 10, dus: 10, gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18,
  unnees: 19, bees: 20, ikkees: 21, bais: 22, baees: 22, teis: 23, chaubees: 24, pachees: 25, pachchees: 25, chhabbees: 26, sattais: 27,
  athais: 28, untees: 29, tees: 30, paintees: 35, chalees: 40, chaalees: 40, paintalees: 45, pachaas: 50, pachas: 50, sattar: 70,
  assi: 80, nabbe: 90, nabbe_: 90,
};
const HI_MULT: Record<string, number> = { sau: 100, hazaar: 1000, hazar: 1000, hajaar: 1000, lakh: 100000, lac: 100000 };
const HI_FRACTION: Record<string, number> = { dedh: 1.5, dhai: 2.5, dhaai: 2.5 };
// Small words that are also common English/Hindi words: only treated as numbers before a multiplier ("do sau").
const AMBIGUOUS = new Set(["do", "che", "ath", "saat", "ek", "teen", "char", "nau"]);

/**
 * Turn spoken Hindi numbers into digits: "do sau das rupaye" -> "210 rupaye", "nau sau meter" -> "900 meter",
 * "dedh hazaar" -> "1500", "pachees november" -> "25 november". Ambiguous short words are only converted
 * when they are part of a phrase with sau/hazaar/lakh.
 */
export function normaliseHindiNumbers(text: string): string {
  const parts = text.split(/(\s+)/);
  const out: string[] = [];
  let i = 0;
  const kind = (w: string) => {
    const k = w.toLowerCase().replace(/[^a-z]/g, "");
    if (k in HI_MULT) return "mult";
    if (k in HI_FRACTION) return "frac";
    if (k in HI_UNITS) return "unit";
    return null;
  };
  while (i < parts.length) {
    if (!kind(parts[i])) {
      out.push(parts[i++]);
      continue;
    }
    // Collect a run of number words (skipping whitespace between them).
    const run: string[] = [];
    let j = i;
    while (j < parts.length && (kind(parts[j]) || (/^\s+$/.test(parts[j]) && j + 1 < parts.length && kind(parts[j + 1])))) {
      if (!/^\s+$/.test(parts[j])) run.push(parts[j].toLowerCase().replace(/[^a-z]/g, ""));
      j++;
    }
    const hasMult = run.some((w) => w in HI_MULT);
    const convertible = hasMult || run.some((w) => w in HI_UNITS && !AMBIGUOUS.has(w));
    if (!convertible) {
      out.push(...parts.slice(i, j));
      i = j;
      continue;
    }
    let total = 0;
    let current = 0;
    for (const w of run) {
      if (w in HI_FRACTION) current = HI_FRACTION[w];
      else if (w in HI_UNITS) current += HI_UNITS[w];
      else if (HI_MULT[w] === 100) current = (current || 1) * 100;
      else {
        total += (current || 1) * HI_MULT[w];
        current = 0;
      }
    }
    out.push(String(Math.round(total + current)));
    i = j;
  }
  return out.join("");
}

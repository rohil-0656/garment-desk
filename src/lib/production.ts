import "server-only";
import { db } from "./db";

export const STAGES = ["cutting", "stitching", "finishing", "packing"] as const;
export type Stage = (typeof STAGES)[number];
const FIELD: Record<Stage, "cut" | "stitched" | "finished" | "packed"> = {
  cutting: "cut",
  stitching: "stitched",
  finishing: "finished",
  packing: "packed",
};

type LotCounts = { targetQty: number; cut: number; stitched: number; finished: number; packed: number; stage: string };

/** The earliest stage that is not complete yet. */
export function currentStage(l: LotCounts): string {
  if (l.stage === "dispatched") return "dispatched";
  if (l.cut < l.targetQty) return "cutting";
  if (l.stitched < l.targetQty) return "stitching";
  if (l.finished < l.targetQty) return "finishing";
  if (l.packed < l.targetQty) return "packing";
  return "packed";
}

/**
 * Add completed pieces at a stage (capped at the lot target) and log it.
 * Uses an atomic increment inside a transaction so two simultaneous updates
 * (e.g. two supervisors on WhatsApp) never overwrite each other.
 */
export async function applyProduction(opts: {
  factoryId: string;
  lotNumber?: string;
  lotId?: string;
  stage: Stage;
  qty: number;
  byName: string;
  source: "app" | "whatsapp";
  note?: string;
}) {
  const qty = Math.round(opts.qty);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100_000) return { ok: false as const, error: "Quantity must be between 1 and 100000" };
  const field = FIELD[opts.stage];

  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findFirst({
      where: { factoryId: opts.factoryId, ...(opts.lotId ? { id: opts.lotId } : { number: (opts.lotNumber ?? "").toUpperCase() }) },
    });
    if (!lot) return { ok: false as const, error: `Lot ${opts.lotNumber ?? ""} not found` };
    if (lot.stage === "dispatched") return { ok: false as const, error: `${lot.number} is already dispatched` };

    const bumped = await tx.lot.update({ where: { id: lot.id }, data: { [field]: { increment: qty } } });
    const before = bumped[field] - qty;
    const capped = Math.min(bumped.targetQty, bumped[field]);
    const saved = await tx.lot.update({
      where: { id: lot.id },
      data: { [field]: capped, stage: currentStage({ ...bumped, [field]: capped }) },
    });
    const added = Math.max(0, capped - before);
    await tx.productionLog.create({
      data: { lotId: lot.id, stage: opts.stage, qty: added, byName: opts.byName.slice(0, 80), source: opts.source, note: opts.note?.slice(0, 200) },
    });
    return { ok: true as const, lot: saved, added, capped: added < qty };
  });
}

import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/** Atomically allocate the next document number (SO-101, PO-101, LOT-101) for a factory. */
export async function nextNumber(factoryId: string, kind: "so" | "po" | "lot"): Promise<string> {
  const field = kind === "so" ? "soSeq" : kind === "po" ? "poSeq" : "lotSeq";
  const f = await db.factory.update({
    where: { id: factoryId },
    data: { [field]: { increment: 1 } },
    select: { soSeq: true, poSeq: true, lotSeq: true },
  });
  const n = 100 + f[field];
  return `${kind === "so" ? "SO" : kind === "po" ? "PO" : "LOT"}-${n}`;
}

type Actor = { id?: string; name?: string } | string | null;

/** Append to the workspace audit trail, with IP and user agent when called inside a request. */
export async function logEvent(factoryId: string, actor: Actor, action: string, detail?: string, result: "ok" | "fail" = "ok") {
  let ip: string | null = null;
  let userAgent: string | null = null;
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    ip = (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? null)?.trim().slice(0, 64) ?? null;
    userAgent = h.get("user-agent")?.slice(0, 300) ?? null;
  } catch {
    // outside a request (scripts, seed)
  }
  const a = typeof actor === "string" || actor === null ? { name: actor ?? undefined } : actor;
  await db.event.create({
    data: { factoryId, userId: a.id ?? null, actor: a.name ?? null, action, detail: detail?.slice(0, 500), result, ip, userAgent },
  });
}

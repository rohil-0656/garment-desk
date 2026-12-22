import Link from "next/link";
import { Mic } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { DaysLeft, Empty, PageHeader, Stat, StatBar, Status } from "@/components/ui";
import { createBlankPO } from "../actions";

export const metadata = { title: "Mill POs" };

export default async function PurchaseOrders() {
  const user = await requireUser();
  const pos = await db.purchaseOrder.findMany({
    where: { factoryId: user.factoryId },
    include: { saleOrder: { select: { number: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const n = (v: number) => v.toLocaleString("en-IN");
  const value = (p: (typeof pos)[number]) => (p.rateMinor != null ? Math.round(p.rateMinor * p.quantity) : null);
  const count = (s: string) => pos.filter((p) => p.status === s).length;
  const onOrder = pos.filter((p) => p.status === "approved" || p.status === "sent").reduce((a, p) => a + (value(p) ?? 0), 0);
  const closed = (s: string) => s === "received" || s === "cancelled";

  return (
    <>
      <PageHeader title="Mill POs" subtitle="Fabric purchase orders, drafted from sale orders and voice notes.">
        <form action={createBlankPO}><button className="btn-ghost">Blank PO</button></form>
        <Link href="/app/voice" className="btn-ghost"><Mic className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />Voice order</Link>
      </PageHeader>

      {pos.length === 0 ? (
        <Empty title="No mill POs yet" body="Open an approved sale order and choose “Draft a mill PO for this order”, or speak a purchase note in Voice order." href="/app/voice" cta="Record a voice order" />
      ) : (
        <>
          <StatBar>
            <Stat label="Drafts to approve" value={count("draft")} />
            <Stat label="Approved, not sent" value={count("approved")} />
            <Stat label="Waiting for fabric" value={count("sent")} />
            <Stat label="Value on order" value={fmtMoney(onOrder)} />
          </StatBar>

          <ul className="mt-6 space-y-2 md:hidden">
            {pos.map((p) => (
              <li key={p.id}>
                <Link href={`/app/purchase-orders/${p.id}`} className="panel block p-4">
                  <span className="flex items-center justify-between gap-3">
                    <span className="num text-sm font-semibold">{p.number}</span>
                    <Status value={p.status} />
                  </span>
                  <span className="mt-1 block truncate text-sm">{p.fabric}{p.color ? `, ${p.color}` : ""}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{p.millName ?? "No mill yet"} · <span className="num">{n(p.quantity)}</span> {p.unit}</span>
                  <span className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
                    <span>Need by <span className="num">{fmtDate(p.needBy)}</span></span>
                    <DaysLeft date={p.needBy} done={closed(p.status)} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          <div className="panel mt-6 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[860px]">
              <thead>
                <tr>
                  <th className="th pl-5">PO</th>
                  <th className="th">Mill</th>
                  <th className="th text-right">Quantity</th>
                  <th className="th text-right">Value</th>
                  <th className="th">Need by</th>
                  <th className="th">For order</th>
                  <th className="th pr-5">Status</th>
                </tr>
              </thead>
              <tbody>
                {pos.map((p) => (
                  <tr key={p.id} className="hover:bg-raised">
                    <td className="td pl-5">
                      <Link href={`/app/purchase-orders/${p.id}`} className="group block">
                        <span className="num font-medium text-link group-hover:underline">{p.number}</span>
                        <span className="block max-w-[240px] truncate text-xs text-muted">{p.fabric}{p.color ? `, ${p.color}` : ""}</span>
                      </Link>
                    </td>
                    <td className="td">{p.millName ?? <span className="text-muted">No mill yet</span>}</td>
                    <td className="td num text-right">{n(p.quantity)} {p.unit}</td>
                    <td className="td num text-right">{fmtMoney(value(p))}</td>
                    <td className="td">
                      <span className="flex items-center gap-2">
                        <span className="num">{fmtDate(p.needBy)}</span>
                        <DaysLeft date={p.needBy} done={closed(p.status)} />
                      </span>
                    </td>
                    <td className="td num">{p.saleOrder?.number ?? <span className="text-muted">—</span>}</td>
                    <td className="td pr-5"><Status value={p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

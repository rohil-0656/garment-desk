import Link from "next/link";
import { Download } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { DaysLeft, Empty, PageHeader, Status } from "@/components/ui";
import { createBlankOrder } from "../actions";

export const metadata = { title: "Orders" };

const TABS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "approved", label: "Approved" },
  { key: "in_production", label: "In production" },
  { key: "dispatched", label: "Dispatched" },
  { key: "cancelled", label: "Cancelled" },
];
const SOURCE: Record<string, string> = { whatsapp: "WhatsApp", paste: "Pasted message", image: "PO photo", voice: "Voice note", manual: "Typed in" };

export default async function Orders({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const user = await requireUser();
  const { status = "all", q = "" } = await searchParams;
  const tab = TABS.some((t) => t.key === status) ? status : "all";
  const search = q ? { OR: [{ number: { contains: q } }, { styleName: { contains: q } }, { buyerName: { contains: q } }] } : {};
  const [orders, counts] = await Promise.all([
    db.saleOrder.findMany({
      where: { factoryId: user.factoryId, ...(tab !== "all" ? { status: tab } : {}), ...search },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    db.saleOrder.groupBy({ by: ["status"], where: { factoryId: user.factoryId, ...search }, _count: { _all: true } }),
  ]);
  const countOf = (key: string) => (key === "all" ? counts.reduce((a, c) => a + c._count._all, 0) : (counts.find((c) => c.status === key)?._count._all ?? 0));
  const n = (v: number) => v.toLocaleString("en-IN");
  const href = (key: string) => `/app/orders?status=${key}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const value = (o: (typeof orders)[number]) => fmtMoney(o.unitPriceMinor != null ? o.unitPriceMinor * o.quantity : null, o.currency);
  const closed = (s: string) => s === "dispatched" || s === "cancelled";

  return (
    <>
      <PageHeader title="Orders" subtitle="Every sale order, from first draft to dispatch.">
        <form action={createBlankOrder}><button className="btn-ghost">Blank order</button></form>
        <a href="/api/export/orders" className="btn-ghost"><Download className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />CSV</a>
        <a href="/api/export/tally" className="btn-ghost"><Download className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />Tally</a>
      </PageHeader>

      {q && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Showing orders matching</span>
          <span className="pill normal-case bg-raised text-ink">{q}</span>
          <Link href={`/app/orders?status=${tab}`} className="text-link hover:underline">Clear search</Link>
        </p>
      )}

      <div className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line" role="tablist" aria-label="Filter by status">
        {TABS.map((t) => {
          const on = tab === t.key;
          return (
            <Link
              key={t.key}
              href={href(t.key)}
              role="tab"
              aria-selected={on}
              className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium ${on ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {t.label}
              <span className={`num rounded-full px-1.5 text-[11px] ${on ? "bg-brand-mist text-link" : "bg-raised text-muted"}`}>{countOf(t.key)}</span>
            </Link>
          );
        })}
      </div>

      {orders.length === 0 ? (
        q || tab !== "all" ? (
          <Empty title="No orders match" body="Try another status, or clear the search." href="/app/orders" cta="Show all orders" />
        ) : (
          <Empty title="No orders yet" body="Paste a buyer's WhatsApp message or upload a PO photo. The AI drafts the sale order for you to approve." href="/app/orders/new" cta="Create the first order" />
        )
      ) : (
        <>
          {/* Phones: one card per order */}
          <ul className="space-y-2 md:hidden">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`/app/orders/${o.id}`} className="panel block p-4">
                  <span className="flex items-center justify-between gap-3">
                    <span className="num text-sm font-semibold">{o.number}</span>
                    <Status value={o.status} />
                  </span>
                  <span className="mt-1 block truncate text-sm">{o.styleName}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{o.buyerName ?? "No buyer"} · <span className="num">{n(o.quantity)}</span> pcs</span>
                  <span className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
                    <span>Ships <span className="num">{fmtDate(o.shipDate)}</span></span>
                    <DaysLeft date={o.shipDate} done={closed(o.status)} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {/* Wider screens: a table */}
          <div className="panel hidden overflow-x-auto md:block">
            <table className="w-full min-w-[860px]">
              <thead>
                <tr>
                  <th className="th pl-5">Order</th>
                  <th className="th">Buyer</th>
                  <th className="th text-right">Pieces</th>
                  <th className="th text-right">Value</th>
                  <th className="th">Ship date</th>
                  <th className="th">Came from</th>
                  <th className="th pr-5">Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-raised">
                    <td className="td pl-5">
                      <Link href={`/app/orders/${o.id}`} className="group block">
                        <span className="num font-medium text-link group-hover:underline">{o.number}</span>
                        <span className="block max-w-[240px] truncate text-xs text-muted">{o.styleName}</span>
                      </Link>
                    </td>
                    <td className="td">{o.buyerName ?? <span className="text-muted">No buyer</span>}</td>
                    <td className="td num text-right">{n(o.quantity)}</td>
                    <td className="td num text-right">{value(o)}</td>
                    <td className="td">
                      <span className="flex items-center gap-2">
                        <span className="num">{fmtDate(o.shipDate)}</span>
                        <DaysLeft date={o.shipDate} done={closed(o.status)} />
                      </span>
                    </td>
                    <td className="td text-muted">{SOURCE[o.source] ?? o.source}</td>
                    <td className="td pr-5"><Status value={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {orders.length === 200 && <p className="mt-3 text-xs text-muted">Showing the newest 200. Use search to find older orders.</p>}
        </>
      )}
    </>
  );
}

import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { aiEnabled, reviewRisks } from "@/lib/loom";
import { DaysLeft, PageHeader, ProgressBar, Stat, StatBar } from "@/components/ui";
import * as rules from "@/lib/rules";

export const metadata = { title: "Risk review" };
export const dynamic = "force-dynamic";

const LEVELS = [
  { key: "high", title: "Act now", tone: "bg-danger-bg text-danger", bar: "bg-danger" },
  { key: "medium", title: "Watch closely", tone: "bg-warn-bg text-warn", bar: "bg-warn" },
  { key: "low", title: "On track", tone: "bg-ok-bg text-ok", bar: "bg-ok" },
] as const;

export default async function Risk({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const user = await requireUser();
  const { run } = await searchParams;
  const orders = await db.saleOrder.findMany({
    where: { factoryId: user.factoryId, status: { in: ["draft", "approved", "in_production"] } },
    include: { lots: true, purchaseOrders: true },
    orderBy: { shipDate: "asc" },
    take: 60,
  });
  const input = {
    orders: orders.map((o) => ({
      number: o.number,
      buyer: o.buyerName,
      style: o.styleName,
      qty: o.quantity,
      shipDate: o.shipDate?.toISOString().slice(0, 10) ?? null,
      status: o.status,
      produced: o.lots.reduce((a, l) => a + l.packed, 0),
      fabricPOs: o.purchaseOrders.length ? o.purchaseOrders.map((p) => `${p.number}:${p.status}`).join(" ") : "none",
    })),
  };
  // Instant rules-based review on every load; the AI review runs only when asked (it costs tokens).
  const result = run && aiEnabled() ? await reviewRisks(user.factoryId, input) : { data: rules.reviewRisks(input), engine: "rules" as const, note: undefined };
  const byNumber = new Map(orders.map((o) => [o.number, o]));
  const risks = result.data.risks;
  const ai = result.engine !== "rules";

  return (
    <>
      <PageHeader title="Risk review" subtitle="Which open orders could ship late or short, and what to do next.">
        {aiEnabled() && (
          <Link href="/app/risk?run=1" className="btn-ghost">
            <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            {ai ? "Run AI review again" : "Run AI review"}
          </Link>
        )}
      </PageHeader>

      <StatBar>
        <Stat label="Open orders checked" value={orders.length} />
        {LEVELS.map((l) => (
          <Stat key={l.key} label={l.title} value={risks.filter((r) => r.level === l.key).length} />
        ))}
      </StatBar>

      <div className="card mt-6">
        <p className="text-xs font-medium text-muted">
          {ai ? `AI review (${result.engine === "groq" ? "Groq" : "Claude"}). Check it before acting.` : "Checked with built-in rules."}
          {result.note ? ` ${result.note}` : ""}
        </p>
        <p className="mt-1 text-base font-medium">{result.data.summary}</p>
      </div>

      {risks.length === 0 ? (
        <p className="card mt-6 text-sm text-muted">Nothing flagged. Open orders with ship dates will be checked here.</p>
      ) : (
        LEVELS.map((l) => {
          const list = risks.filter((r) => r.level === l.key);
          if (list.length === 0) return null;
          return (
            <section key={l.key} className="mt-6">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <span className={`h-2 w-2 rounded-full ${l.bar}`} aria-hidden="true" />
                {l.title}
                <span className="num font-normal text-muted">{list.length}</span>
              </h2>
              <ul className="panel divide-y divide-line">
                {list.map((r, i) => {
                  const o = byNumber.get(r.ref);
                  const packed = o ? o.lots.reduce((a, x) => a + x.packed, 0) : 0;
                  return (
                    <li key={`${r.ref}-${i}`} className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_240px] md:items-center md:gap-6">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          {o ? <Link className="num font-medium text-link hover:underline" href={`/app/orders/${o.id}`}>{r.ref}</Link> : <span className="num font-medium">{r.ref}</span>}
                          {o && <span className="truncate">{o.styleName}</span>}
                          <span className={`pill normal-case ${l.tone}`}>{l.title}</span>
                        </p>
                        <p className="mt-1 text-sm">{r.reason}</p>
                        <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
                          <ArrowRight className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                          <span>{r.action}</span>
                        </p>
                      </div>
                      {o && (
                        <div className="text-xs text-muted">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span>Ships <span className="num">{fmtDate(o.shipDate)}</span></span>
                            <DaysLeft date={o.shipDate} />
                          </div>
                          <ProgressBar value={packed} max={o.quantity} />
                          <p className="mt-1">Packed <span className="num">{packed.toLocaleString("en-IN")}</span> of <span className="num">{o.quantity.toLocaleString("en-IN")}</span></p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </>
  );
}

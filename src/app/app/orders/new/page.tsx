import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiEnabled, aiProvider } from "@/lib/loom";
import { Crumbs, PageHeader, Panel } from "@/components/ui";
import { Submit } from "@/components/submit";
import { createOrderFromInput } from "../../actions";

export const metadata = { title: "New order" };

const EXAMPLE = `Hi, this is Rahul from Urban Threads. Need 480 pcs indigo denim shirts, slim fit.
Sizes S-80 M-160 L-160 XL-80. Rate 385 per pc. Ship by 12 Dec please.`;

export default async function NewOrder() {
  const user = await requireUser();
  const buyers = await db.buyer.findMany({ where: { factoryId: user.factoryId }, orderBy: { name: "asc" } });
  const ai = aiEnabled();
  const readsPdf = aiProvider() !== "groq";
  return (
    <>
      <Crumbs items={[{ href: "/app/orders", label: "Orders" }, { label: "New order" }]} />
      <PageHeader title="New order from a message" subtitle="Paste what the buyer sent, or attach their PO. You get a draft to check; nothing is issued until you approve." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form action={createOrderFromInput} className="panel h-fit">
          <div className="p-5">
            <label className="label" htmlFor="text">Buyer’s message, email or PO text</label>
            <textarea id="text" name="text" rows={9} className="input" placeholder={EXAMPLE} />
          </div>
          <div className="grid gap-4 border-t border-line p-5 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="file">Or attach a PO {ai && readsPdf ? "photo or PDF" : "photo"}</label>
              <input
                id="file"
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                className="input file:mr-3 file:rounded-lg file:border-0 file:bg-raised file:px-3 file:py-1 file:text-sm file:font-medium file:text-ink"
              />
              <p className="mt-1 text-xs text-muted">
                {!ai ? "Reading photos needs the AI switched on. Paste the text instead." : readsPdf ? "A clear photo, screenshot or PDF." : "A clear photo or screenshot. For a PDF, paste its text above."}
              </p>
            </div>
            <div>
              <label className="label" htmlFor="buyerId">Buyer</label>
              <select id="buyerId" name="buyerId" className="input" defaultValue="">
                <option value="">Work it out from the message</option>
                {buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <p className="mt-1 text-xs text-muted">Leave it, and the buyer is matched by name.</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-4">
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ai ? "bg-ok" : "bg-warn"}`} aria-hidden="true" />
              {ai ? "AI is on" : "AI is off, so built-in rules will read the text"}
            </p>
            <Submit pending="Reading…">Draft the order</Submit>
          </div>
        </form>

        <Panel title="What happens next" className="h-fit">
          <ol className="space-y-4 px-5 py-4 text-sm">
            <li className="flex gap-3">
              <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold">1</span>
              <span>The message is read and the order fields are filled in: buyer, style, fabric, sizes, price and ship date.</span>
            </li>
            <li className="flex gap-3">
              <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold">2</span>
              <span>You check the draft. Anything unclear is listed for you to confirm.</span>
            </li>
            <li className="flex gap-3">
              <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold">3</span>
              <span>You approve it. Only then can fabric be ordered and lots started.</span>
            </li>
          </ol>
          <p className="border-t border-line px-5 py-4 text-xs text-muted">Hinglish works too. “Dedh sau rupaye” is read as ₹150.</p>
        </Panel>
      </div>
    </>
  );
}

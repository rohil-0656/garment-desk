import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { db, logEvent } from "@/lib/db";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const tallyDate = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
const rupees = (minor: number) => (minor / 100).toFixed(2);

/** Tally Prime import file: approved sale orders as Sales Order vouchers (max 5,000). */
export async function GET() {
  const user = await getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const orders = await db.saleOrder.findMany({
    where: { factoryId: user.factoryId, status: { in: ["approved", "in_production", "dispatched"] } },
    include: { buyer: true },
    orderBy: { createdAt: "asc" },
    take: 5000,
  });

  const vouchers = orders
    .map((o) => {
      const party = esc(o.buyer?.name ?? o.buyerName ?? "Cash");
      const rateMinor = o.unitPriceMinor ?? 0;
      const amount = rupees(rateMinor * o.quantity); // integer paise maths, formatted once
      const narration = esc(`${o.styleName}${o.shipDate ? ` ship ${o.shipDate.toISOString().slice(0, 10)}` : ""}`);
      return [
        `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Sales Order" ACTION="Create">`,
        `<DATE>${tallyDate(o.approvedAt ?? o.createdAt)}</DATE>`,
        `<VOUCHERNUMBER>${esc(o.number)}</VOUCHERNUMBER><VOUCHERTYPENAME>Sales Order</VOUCHERTYPENAME>`,
        `<PARTYLEDGERNAME>${party}</PARTYLEDGERNAME><NARRATION>${narration}</NARRATION>`,
        `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(o.styleName)}</STOCKITEMNAME>`,
        `<RATE>${rupees(rateMinor)}/pcs</RATE><ACTUALQTY>${o.quantity} pcs</ACTUALQTY><BILLEDQTY>${o.quantity} pcs</BILLEDQTY><AMOUNT>${amount}</AMOUNT>`,
        `<ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>${amount}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>`,
        `</ALLINVENTORYENTRIES.LIST>`,
        `<LEDGERENTRIES.LIST><LEDGERNAME>${party}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amount}</AMOUNT></LEDGERENTRIES.LIST>`,
        `</VOUCHER></TALLYMESSAGE>`,
      ].join("\n");
    })
    .join("\n");

  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`,
    `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(user.factory.name)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    `<REQUESTDATA>`,
    vouchers,
    `</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`,
  ].join("\n");

  await logEvent(user.factoryId, { id: user.id, name: user.name }, "export.tally_xml", `${orders.length} vouchers`);
  return new NextResponse(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="tally-sale-orders.xml"`, "Cache-Control": "no-store" },
  });
}

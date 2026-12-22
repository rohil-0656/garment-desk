/**
 * Demo data: one factory with buyers, mills, orders, a mill PO and lots.
 * Run with `npm run db:seed`. Safe to re-run: it replaces the demo factory only.
 *
 * Demo logins (change or delete before going live):
 *   owner@demo.test       / demo-factory-passphrase-2026   (owner)
 *   supervisor@demo.test  / demo-factory-passphrase-2026   (supervisor, WhatsApp 919800000002)
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const day = (n: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n));

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "1") {
    throw new Error("Refusing to seed demo users into a production database.");
  }
  const existing = await db.user.findUnique({ where: { email: "owner@demo.test" } });
  if (existing) await db.factory.delete({ where: { id: existing.factoryId } });

  const hash = await bcrypt.hash("demo-factory-passphrase-2026", 12);
  const f = await db.factory.create({
    data: {
      name: "Shakti Apparels (demo)",
      city: "Tiruppur",
      gstin: "33ABCDE1234F1Z5",
      soSeq: 3,
      poSeq: 1,
      lotSeq: 2,
      users: {
        create: [
          { name: "Asha Kumar", email: "owner@demo.test", role: "owner", phone: "919800000001", passwordHash: hash },
          { name: "Ravi (Floor)", email: "supervisor@demo.test", role: "supervisor", phone: "919800000002", passwordHash: hash },
        ],
      },
    },
  });

  const [urban, coast] = await Promise.all([
    db.buyer.create({ data: { factoryId: f.id, name: "Urban Threads", phone: "919811111111", email: "buying@urbanthreads.test" } }),
    db.buyer.create({ data: { factoryId: f.id, name: "Coastline Retail", phone: "919822222222" } }),
  ]);
  const [arvind] = await Promise.all([
    db.mill.create({ data: { factoryId: f.id, name: "Arvind Mills", fabrics: "denim, chambray, oxford", defaultRateMinor: 21000, phone: "919833333333" } }),
    db.mill.create({ data: { factoryId: f.id, name: "KPR Knits", fabrics: "jersey, pique, fleece, french terry", defaultRateMinor: 42000, phone: "919844444444" } }),
  ]);

  const so1 = await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-101", buyerId: urban.id, buyerName: urban.name, styleName: "Indigo denim shirt", garmentType: "shirt",
      fabric: "Denim", color: "Indigo", quantity: 480, sizes: JSON.stringify([{ size: "S", qty: 80 }, { size: "M", qty: 160 }, { size: "L", qty: 160 }, { size: "XL", qty: 80 }]),
      shipDate: day(20), unitPriceMinor: 38500, status: "in_production", source: "whatsapp", approvedAt: day(-6),
      rawInput: "Need 480 pcs indigo denim shirts S-80 M-160 L-160 XL-80, rate 385, ship in 3 weeks",
    },
  });
  const so2 = await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-102", buyerId: coast.id, buyerName: coast.name, styleName: "Black crew t-shirt", garmentType: "t-shirt",
      fabric: "Jersey", color: "Black", quantity: 1200, sizes: JSON.stringify([{ size: "M", qty: 400 }, { size: "L", qty: 500 }, { size: "XL", qty: 300 }]),
      shipDate: day(8), unitPriceMinor: 16500, status: "in_production", source: "paste", approvedAt: day(-15),
    },
  });
  await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-103", buyerId: urban.id, buyerName: urban.name, styleName: "Olive chino trouser", garmentType: "trouser",
      fabric: "Twill", color: "Olive", quantity: 600, sizes: "[]", shipDate: day(28), unitPriceMinor: 52000, status: "draft", source: "whatsapp",
      rawInput: "Also olive chinos 600 pcs, 520 rate, end of next month", aiNotes: "Drafted with offline rules. Check: size breakdown", aiConfidence: 0.64,
    },
  });

  await db.purchaseOrder.create({
    data: {
      factoryId: f.id, number: "PO-101", millId: arvind.id, millName: arvind.name, saleOrderId: so1.id, fabric: "Denim", color: "Indigo",
      quantity: 807, unit: "m", rateMinor: 21000, needBy: day(-1), status: "received", source: "loom", approvedAt: day(-6),
      aiNotes: "Drafted by Loom (Claude). 480 pcs × 1.6 m/pc + 5% wastage = 807 m.",
    },
  });

  const lot1 = await db.lot.create({ data: { factoryId: f.id, number: "LOT-101", saleOrderId: so1.id, targetQty: 480, cut: 480, stitched: 220, stage: "stitching" } });
  await db.lot.create({ data: { factoryId: f.id, number: "LOT-102", saleOrderId: so2.id, targetQty: 1200, cut: 1200, stitched: 1200, finished: 900, packed: 300, stage: "finishing" } });
  await db.productionLog.create({ data: { lotId: lot1.id, stage: "stitching", qty: 220, byName: "Ravi (Floor)", source: "whatsapp", note: "LOT-101 stitching 220 done" } });

  await db.event.createMany({
    data: [
      { factoryId: f.id, actor: "Asha Kumar", action: "so.approved", detail: "SO-101" },
      { factoryId: f.id, actor: "Ravi (Floor)", action: "lot.update", detail: "LOT-101 stitching +220" },
      { factoryId: f.id, actor: "Urban Threads", action: "so.drafted", detail: "SO-103 from WhatsApp" },
    ],
  });
  console.log("Seeded demo factory. Login: owner@demo.test / demo-factory-passphrase-2026");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());

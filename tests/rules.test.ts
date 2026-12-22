import { describe, expect, it } from "vitest";
import * as rules from "@/lib/rules";
import { fmtMoney, fromMinor, toMinor } from "@/lib/format";
import { passwordProblem } from "@/lib/security";

describe("offline order parser", () => {
  it("reads quantity, sizes, price, date, buyer", () => {
    const d = rules.parseSaleOrder("Hi, Rahul from Urban Threads. Need 480 pcs indigo denim shirts S-80 M-160 L-160 XL-80. Rate 385. Ship by 12 Dec 2030.");
    expect(d.quantity).toBe(480);
    expect(d.sizes).toEqual([{ size: "S", qty: 80 }, { size: "M", qty: 160 }, { size: "L", qty: 160 }, { size: "XL", qty: 80 }]);
    expect(d.unitPrice).toBe(385);
    expect(d.shipDate).toBe("2030-12-12");
    expect(d.garmentType).toBe("shirt");
    expect(d.buyerName).toBe("Urban Threads");
  });

  it("does not mistake quantities for sizes", () => {
    expect(rules.parseSaleOrder("This is for 500 pieces of white polo").sizes).toEqual([]);
  });

  it("reads numeric waist sizes only with a separator", () => {
    expect(rules.parseSaleOrder("Jeans 32-100 34-150").sizes).toEqual([{ size: "32", qty: 100 }, { size: "34", qty: 150 }]);
  });
});

describe("offline classifier", () => {
  it("detects production updates and status queries", () => {
    expect(rules.classifyInbound("LOT-101 stitching 150 done", "supervisor")).toMatchObject({ intent: "production_update", lotNumber: "LOT-101", stage: "stitching", qty: 150 });
    expect(rules.classifyInbound("status of SO-101?", "buyer")).toMatchObject({ intent: "status_query", orderNumber: "SO-101" });
  });
});

describe("mill PO maths", () => {
  it("applies consumption and wastage", () => {
    const po = rules.millPOFromOrder({ number: "SO-1", garmentType: "shirt", fabric: "Denim", color: null, quantity: 480, shipDate: null }, [], 5);
    expect(po.quantity).toBe(807);
    expect(po.unit).toBe("m");
  });
});

describe("money", () => {
  it("converts to paise without float drift and rejects bad values", () => {
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor(385.55)).toBe(38555);
    expect(toMinor(-1)).toBeNull();
    expect(toMinor(Number.NaN)).toBeNull();
    expect(fromMinor(38555)).toBe(385.55);
    expect(fmtMoney(38555)).toContain("385.55");
  });
});

describe("password policy", () => {
  it("requires 15+ characters and allows long passphrases", () => {
    expect(passwordProblem("short")).toMatch(/15/);
    expect(passwordProblem("a perfectly fine passphrase")).toBeNull();
    expect(passwordProblem("x".repeat(257))).toMatch(/256/);
  });
});

describe("Hindi number words", () => {
  it("converts spoken numbers to digits without touching normal words", () => {
    expect(rules.normaliseHindiNumbers("nau sau meter, rate do sau das rupaye, pachees november tak")).toBe("900 meter, rate 210 rupaye, 25 november tak");
    expect(rules.normaliseHindiNumbers("dedh hazaar pcs aur dhai sau kg")).toBe("1500 pcs aur 250 kg");
    expect(rules.normaliseHindiNumbers("das ounce wala")).toBe("10 ounce wala");
    expect(rules.normaliseHindiNumbers("please do it so we can ship")).toBe("please do it so we can ship");
    expect(rules.normaliseHindiNumbers("ek lakh bees hazaar")).toBe("120000");
  });
});

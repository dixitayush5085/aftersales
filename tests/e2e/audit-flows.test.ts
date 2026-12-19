import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
for (const line of readFileSync(".env", "utf8").split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq < 0) continue;
  const key = trimmed.slice(0, eq);
  let value = trimmed.slice(eq + 1);
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  if (!process.env[key]) process.env[key] = value;
}

const MARK = `e2e-${Date.now()}`;

test("multi-line sale deducts stock, stores HSN and GST choice, and void restores", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { recordSaleLines, voidSaleGroup } = await import("../../src/lib/record-company-sale");
  const { InventoryItem, InventoryLot, SaleLog, StockMovement } = await import("../../src/models/ops");
  const { Client } = await import("../../src/models/client");
  const { User } = await import("../../src/models/user");
  await dbConnect();

  const manager = await User.create({ name: MARK, email: `${MARK}@e2e.test`, role: "MANAGER", isActive: true });
  const seller = await User.create({
    name: `${MARK}-am`,
    email: `${MARK}-am@e2e.test`,
    role: "ACCOUNT_SPECIALIST",
    isActive: true,
    managerId: manager._id,
    track: "all_platforms",
  });
  const client = await Client.create({
    lmsLeadId: MARK,
    name: MARK,
    mobile: `9${String(Date.now()).slice(-9)}`,
    trackingToken: MARK,
    track: "all_platforms",
    salesAmount: 5000,
  });
  const lot = await InventoryLot.create({ clientId: null, purchasedAt: new Date(), notes: MARK, amount: 0, createdById: seller._id });
  const box = await InventoryItem.create({
    lotId: lot._id,
    pool: "admin",
    sku: `${MARK}-A`,
    skuNumber: 8_000_001,
    name: "Box",
    hsn: "48191010",
    gstRate: 12,
    basePricePaise: 4500,
    purchaseCostPaise: 2200,
    quantity: 10,
    remaining: 10,
    track: "all_platforms",
    isActive: true,
  });
  const tape = await InventoryItem.create({
    lotId: lot._id,
    pool: "admin",
    sku: `${MARK}-B`,
    skuNumber: 8_000_002,
    name: "Tape",
    hsn: "39191000",
    gstRate: 18,
    basePricePaise: 5500,
    quantity: 4,
    remaining: 4,
    track: "all_platforms",
    isActive: true,
  });

  const sale = await recordSaleLines({
    clientId: String(client._id),
    actorId: String(seller._id),
    notes: MARK,
    proofUrl: "",
    now: new Date(),
    lines: [
      { itemId: String(box._id), units: 2, gstTreatment: "included", discount: 10 },
      { itemId: String(tape._id), units: 1, gstTreatment: "none" },
    ],
  });
  assert.equal(sale.lines, 2);
  assert.equal((await InventoryItem.findById(box._id))?.remaining, 8);
  assert.equal((await InventoryItem.findById(box._id))?.basePricePaise, 4500);
  assert.equal((await InventoryItem.findById(box._id))?.purchaseCostPaise, 2200);
  assert.equal((await InventoryItem.findById(tape._id))?.remaining, 3);
  const rows = await SaleLog.find({ saleGroupId: sale.saleGroupId }).lean();
  assert.equal(rows.length, 2);
  assert.equal(String(rows[0].managerId), String(manager._id));
  const taxed = rows.find((row) => row.sku === `${MARK}-A`);
  const plain = rows.find((row) => row.sku === `${MARK}-B`);
  assert.equal(taxed?.hsn, "48191010");
  assert.equal(taxed?.gstTreatment, "included");
  assert.equal(taxed?.discountAmount, 10);
  assert.equal(taxed?.catalogUnitBasePaise, 4500);
  assert.equal(taxed?.unitBasePricePaise, 4500);
  assert.ok((taxed?.gstAmount ?? 0) > 0);
  assert.equal(plain?.gstTreatment, "none");
  assert.equal(plain?.gstRate, 0);

  await assert.rejects(
    () =>
      recordSaleLines({
        clientId: String(client._id),
        actorId: String(seller._id),
        notes: MARK,
        proofUrl: "",
        now: new Date(),
        lines: [{ itemId: String(tape._id), units: 9 }],
      }),
    /Only 3/,
  );
  assert.equal((await InventoryItem.findById(tape._id))?.remaining, 3);

  await voidSaleGroup(sale.saleGroupId, String(seller._id));
  assert.equal((await InventoryItem.findById(box._id))?.remaining, 10);
  assert.equal((await InventoryItem.findById(tape._id))?.remaining, 4);

  await StockMovement.deleteMany({ note: MARK });
  await StockMovement.deleteMany({ itemId: { $in: [box._id, tape._id] } });
  await SaleLog.deleteMany({ clientId: client._id });
  await InventoryItem.deleteMany({ _id: { $in: [box._id, tape._id] } });
  await InventoryLot.deleteOne({ _id: lot._id });
  await Client.deleteOne({ _id: client._id });
  await User.deleteMany({ _id: { $in: [seller._id, manager._id] } });
});

test("specialist SKU sales keep catalog price and apply discounts only", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { recordSaleLines, voidSaleGroup } = await import("../../src/lib/record-company-sale");
  const { InventoryItem, InventoryLot, SaleLog, StockMovement } = await import("../../src/models/ops");
  const { Client } = await import("../../src/models/client");
  const { User } = await import("../../src/models/user");
  await dbConnect();

  const mark = `${MARK}-lock`;
  const manager = await User.create({ name: mark, email: `${mark}@e2e.test`, role: "MANAGER", isActive: true });
  const seller = await User.create({
    name: `${mark}-am`,
    email: `${mark}-am@e2e.test`,
    role: "ACCOUNT_SPECIALIST",
    isActive: true,
    managerId: manager._id,
    track: "all_platforms",
  });
  const client = await Client.create({
    lmsLeadId: mark,
    name: mark,
    mobile: `7${String(Date.now()).slice(-9)}`,
    trackingToken: mark,
    track: "all_platforms",
    salesAmount: 5000,
  });
  const lot = await InventoryLot.create({ clientId: null, purchasedAt: new Date(), notes: mark, amount: 0, createdById: seller._id });
  const box = await InventoryItem.create({
    lotId: lot._id,
    pool: "admin",
    sku: `${mark}-A`,
    skuNumber: 8_100_000 + (Date.now() % 10_000),
    name: `${mark} Box`,
    hsn: "48191010",
    gstRate: 12,
    basePricePaise: 4500,
    purchaseCostPaise: 1800,
    quantity: 6,
    remaining: 6,
    track: "all_platforms",
    isActive: true,
  });

  await assert.rejects(
    () =>
      recordSaleLines({
        clientId: String(client._id),
        actorId: String(seller._id),
        notes: mark,
        proofUrl: "",
        now: new Date(),
        lines: [{ itemId: String(box._id), units: 2, unitPrice: 1, gstTreatment: "included" }],
      }),
    /locked to the catalog price/,
  );
  assert.equal((await InventoryItem.findById(box._id))?.remaining, 6);
  assert.equal((await InventoryItem.findById(box._id))?.basePricePaise, 4500);
  assert.equal((await InventoryItem.findById(box._id))?.purchaseCostPaise, 1800);

  const sale = await recordSaleLines({
    clientId: String(client._id),
    actorId: String(seller._id),
    notes: mark,
    proofUrl: "",
    now: new Date(),
    lines: [{ itemId: String(box._id), units: 2, unitPrice: 45, discount: 10, gstTreatment: "included" }],
  });
  const row = await SaleLog.findOne({ saleGroupId: sale.saleGroupId }).lean();
  assert.equal(row?.unitBasePricePaise, 4500);
  assert.equal(row?.catalogUnitBasePaise, 4500);
  assert.equal(row?.discountAmount, 10);
  assert.equal(row?.taxableAmount, 80);
  assert.equal((await InventoryItem.findById(box._id))?.basePricePaise, 4500);
  assert.equal((await InventoryItem.findById(box._id))?.purchaseCostPaise, 1800);
  assert.equal(sale.discountAmount, 10);

  await assert.rejects(
    () =>
      recordSaleLines({
        clientId: String(client._id),
        actorId: String(seller._id),
        notes: mark,
        proofUrl: "",
        now: new Date(),
        lines: [{ itemId: String(box._id), units: 1, discount: 50 }],
      }),
    /cannot exceed/,
  );
  assert.equal((await InventoryItem.findById(box._id))?.remaining, 4);

  await voidSaleGroup(sale.saleGroupId, String(seller._id));
  await StockMovement.deleteMany({ itemId: box._id });
  await SaleLog.deleteMany({ clientId: client._id });
  await InventoryItem.deleteOne({ _id: box._id });
  await InventoryLot.deleteOne({ _id: lot._id });
  await Client.deleteOne({ _id: client._id });
  await User.deleteMany({ _id: { $in: [seller._id, manager._id] } });
});

test("replayed LMS conversion does not overwrite salesAmount", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { upsertConvertedClient } = await import("../../src/lib/ingest");
  const { Client } = await import("../../src/models/client");
  await dbConnect();
  const lead = `${MARK}-lead`;
  await upsertConvertedClient({
    event: "client.converted",
    lmsLeadId: lead,
    name: MARK,
    mobile: `8${String(Date.now()).slice(-9)}`,
    salesAmount: 10000,
    gstin: "27ABCDE1234F1Z5",
    companyName: "E2E Co",
    productPlan: "BASIC",
    platforms: ["amazon"],
  });
  await Client.updateOne({ lmsLeadId: lead }, { $set: { salesAmount: 7777 } });
  await upsertConvertedClient({
    event: "client.converted",
    lmsLeadId: lead,
    name: MARK,
    mobile: `8${String(Date.now()).slice(-9)}`,
    salesAmount: 10000,
  });
  const saved = await Client.findOne({ lmsLeadId: lead }).lean();
  assert.equal(saved?.salesAmount, 7777);
  assert.equal(saved?.companyName, "E2E Co");
  assert.equal(saved?.track, "amazon_fba");
  await Client.deleteOne({ lmsLeadId: lead });
});

test("LMS conversion maps contact, GST, address, amount, and all-platform scope", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { upsertConvertedClient } = await import("../../src/lib/ingest");
  const { Client } = await import("../../src/models/client");
  const { Payment } = await import("../../src/models/payment");
  await dbConnect();
  const lead = `${MARK}-handoff`;
  await upsertConvertedClient({
    event: "client.converted",
    lmsLeadId: lead,
    name: MARK,
    mobile: `6${String(Date.now()).slice(-9)}`,
    email: "handoff@example.test",
    state: "Karnataka",
    city: "Bengaluru",
    address: "12 MG Road",
    pincode: "560001",
    gstStatus: "YES",
    gstin: "29ABCDE1234F1Z5",
    gstRate: 18,
    saleAmount: 7500,
    amountPaid: 200,
    productPlan: "STANDARD",
    platformScope: "all",
    platforms: ["amazon"],
  });
  const saved = await Client.findOne({ lmsLeadId: lead }).lean();
  assert.equal(saved?.email, "handoff@example.test");
  assert.equal(saved?.state, "Karnataka");
  assert.equal(saved?.address, "12 MG Road");
  assert.equal(saved?.gstStatus, "YES");
  assert.equal(saved?.gstin, "29ABCDE1234F1Z5");
  assert.equal(saved?.salesAmount, 7500);
  assert.equal(saved?.track, "all_platforms");
  assert.deepEqual(saved?.platforms, ["amazon", "flipkart", "meesho"]);
  const payments = await Payment.countDocuments({ clientId: saved?._id, source: "lms" });
  assert.equal(payments, 1);
  await upsertConvertedClient({
    event: "client.converted",
    lmsLeadId: lead,
    name: MARK,
    mobile: saved?.mobile || "",
    email: "handoff@example.test",
    saleAmount: 7500,
    amountPaid: 200,
    platformScope: "all",
  });
  assert.equal(await Client.countDocuments({ lmsLeadId: lead }), 1);
  assert.equal(await Payment.countDocuments({ clientId: saved?._id, source: "lms" }), 1);
  await Payment.deleteMany({ clientId: saved?._id });
  await Client.deleteOne({ lmsLeadId: lead });
});

test("Amazon FBA scope does not include an All Platforms client", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { clientMatchFor } = await import("../../src/lib/rbac");
  const { Client } = await import("../../src/models/client");
  const { User } = await import("../../src/models/user");
  await dbConnect();
  const user = await User.create({
    name: MARK,
    email: `${MARK}-fba@e2e.test`,
    role: "ACCOUNT_SPECIALIST",
    isActive: true,
    track: "amazon_fba",
  });
  const client = await Client.create({
    lmsLeadId: `${MARK}-all`,
    name: MARK,
    mobile: `7${String(Date.now()).slice(-9)}`,
    trackingToken: `${MARK}-all`,
    track: "all_platforms",
    primaryAmId: user._id,
  });
  const { Client: ClientModel } = await import("../../src/models/client");
  const match = await clientMatchFor({ id: String(user._id), role: "ACCOUNT_SPECIALIST", name: MARK, email: user.email });
  const visible = await ClientModel.findOne({ _id: client._id, ...match });
  assert.equal(visible, null);
  await Client.deleteOne({ _id: client._id });
  await User.deleteOne({ _id: user._id });
});

test("aging filters accept 180 and 365 days", async () => {
  const { getInventoryOverview } = await import("../../src/lib/queries/inventory");
  const year = await getInventoryOverview({ aging: "365", status: "active" });
  const half = await getInventoryOverview({ aging: "180", status: "active" });
  assert.equal(year.filters.aging, "365");
  assert.equal(half.filters.aging, "180");
  assert.ok(year.summary.aging.d365);
  assert.ok(half.summary.aging.d180);
});

test("pending balance tracks partial payments against the plan amount", async () => {
  const { summarizePayments } = await import("../../src/lib/payments-math");
  const unpaid = summarizePayments(10000, []);
  assert.equal(unpaid.pending, 10000);
  assert.equal(unpaid.status, "unpaid");
  const partial = summarizePayments(10000, [{ amount: 2500 }, { amount: 2500.5 }]);
  assert.equal(partial.paid, 5000.5);
  assert.equal(partial.pending, 4999.5);
  assert.equal(partial.status, "partial");
  const paid = summarizePayments(10000, [{ amount: 10000 }]);
  assert.equal(paid.pending, 0);
  assert.equal(paid.status, "paid");
  const voided = summarizePayments(10000, [{ amount: 4000, voidedAt: new Date() }, { amount: 1000 }]);
  assert.equal(voided.pending, 9000);
});

test("GST CSV export quotes values and keeps GSTR-1 columns", async () => {
  const { invoicesToCsv, INVOICE_CSV_HEADERS } = await import("../../src/lib/invoice-csv");
  const csv = invoicesToCsv([
    {
      number: "INV/26-27/0001",
      invoiceDate: "2026-12-19",
      status: "ISSUED",
      supplyType: "B2B",
      recipientName: "Acme, Pvt Ltd",
      recipientGstin: "27ABCDE1234F1Z5",
      placeOfSupply: "27-Maharashtra",
      reverseCharge: false,
      gstRate: 18,
      gstTreatment: "GST",
      taxable: 1000,
      cgst: 90,
      sgst: 90,
      igst: 0,
      roundOff: 0,
      total: 1180,
      amountReceived: 1180,
      balanceDue: 0,
      paymentStatus: "PAID",
      voidReason: "",
    },
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes(INVOICE_CSV_HEADERS.join(",")));
  assert.ok(csv.includes('"Acme, Pvt Ltd"'));
  assert.ok(csv.includes("1000.00"));
  assert.ok(csv.includes("1180.00"));
});

test("SKU names are unique regardless of case", async () => {
  const { dbConnect } = await import("../../src/lib/db");
  const { assertUniqueSkuName } = await import("../../src/lib/sku");
  const { InventoryItem, InventoryLot } = await import("../../src/models/ops");
  const { User } = await import("../../src/models/user");
  await dbConnect();
  const user = await User.create({ name: MARK, email: `${MARK}-sku@e2e.test`, role: "ADMIN", isActive: true });
  const lot = await InventoryLot.create({ clientId: null, purchasedAt: new Date(), notes: MARK, amount: 0, createdById: user._id });
  const item = await InventoryItem.create({
    lotId: lot._id,
    pool: "admin",
    sku: `${MARK}-UNIQ`,
    skuNumber: 8_000_099,
    name: "Pack Box",
    quantity: 1,
    remaining: 1,
    isActive: true,
  });
  await assert.rejects(() => assertUniqueSkuName("pack box", { pool: "admin" }), /already exists/);
  await assertUniqueSkuName("pack box", { pool: "admin", excludeId: String(item._id) });
  await InventoryItem.deleteOne({ _id: item._id });
  await InventoryLot.deleteOne({ _id: lot._id });
  await User.deleteOne({ _id: user._id });
});

test("invoice lines keep HSN and expose balance due", async () => {
  const { computeInvoice } = await import("../../src/lib/invoice-math");
  const calc = computeInvoice({
    items: [{ description: "Box", sacCode: "998314", hsn: "48191010", quantity: 2, rate: 45, discount: 0 }],
    gstRate: 12,
    isInterState: false,
  });
  assert.equal(calc.lines[0].hsn, "48191010");
  assert.ok(calc.amountInWords.length > 0);
  const received = 50;
  const balance = Math.max(0, Math.round((calc.grandTotal - received) * 100) / 100);
  assert.ok(balance > 0);
  assert.ok(balance < calc.grandTotal);
});

test.after(async () => {
  const mongoose = await import("mongoose");
  await mongoose.default.disconnect();
});

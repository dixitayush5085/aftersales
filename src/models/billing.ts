import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** Singleton (`_id: "billing"`): the supplier details printed on every invoice. Admin edits it. */
const BillingSettingsSchema = new Schema(
  {
    _id: { type: String, default: "billing" },
    legalName: { type: String, default: "" },
    tradeName: { type: String, default: "" },
    gstin: { type: String, default: "" },
    addressLine1: { type: String, default: "" },
    addressLine2: { type: String, default: "" },
    city: { type: String, default: "" },
    state: { type: String, default: "" },
    stateCode: { type: String, default: "" },
    pincode: { type: String, default: "" },
    email: { type: String, default: "" },
    phone: { type: String, default: "" },
    defaultSacCode: { type: String, default: "998314" },
    /** May contain `{FY}`, replaced by the financial year ("26-27"). */
    invoicePrefix: { type: String, default: "INV/{FY}/" },
    bankDetails: {
      accountName: { type: String, default: "" },
      bankName: { type: String, default: "" },
      accountNumber: { type: String, default: "" },
      ifsc: { type: String, default: "" },
      upiId: { type: String, default: "" },
    },
    signatoryLabel: { type: String, default: "Authorized Signatory" },
    updatedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

export type BillingSettingsDoc = InferSchemaType<typeof BillingSettingsSchema>;
export const BillingSettings: Model<BillingSettingsDoc> =
  (mongoose.models.BillingSettings as Model<BillingSettingsDoc>) ||
  mongoose.model<BillingSettingsDoc>("BillingSettings", BillingSettingsSchema);

const SupplierSchema = new Schema(
  {
    legalName: String,
    tradeName: String,
    gstin: String,
    addressLine1: String,
    addressLine2: String,
    city: String,
    state: String,
    stateCode: String,
    pincode: String,
    email: String,
    phone: String,
    bankDetails: { accountName: String, bankName: String, accountNumber: String, ifsc: String, upiId: String },
    signatoryLabel: String,
  },
  { _id: false },
);

const RecipientSchema = new Schema(
  {
    clientName: String,
    brandOrCompanyName: String,
    billingAddress: String,
    recipientGstin: { type: String, default: "" },
    placeOfSupplyState: String,
    placeOfSupplyStateCode: String,
  },
  { _id: false },
);

const ItemSchema = new Schema(
  {
    description: String,
    sacCode: String,
    hsn: { type: String, default: "" },
    quantity: Number,
    rate: Number,
    discount: { type: Number, default: 0 },
    taxableValue: Number,
    cgstAmount: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    total: Number,
  },
  { _id: false },
);

/**
 * A GST tax invoice. The supplier, recipient, lines and tax figures are a snapshot taken at
 * issue and are never edited afterwards; the only change allowed is voiding (number is kept).
 */
const InvoiceSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    financialYear: { type: String, required: true, index: true },
    sequence: { type: Number, required: true },
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    saleGroupId: { type: Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ["ISSUED", "VOID"], default: "ISSUED" },
    invoiceDate: { type: Date, required: true },
    supplier: { type: SupplierSchema, required: true },
    recipient: { type: RecipientSchema, required: true },
    /** B2B when the recipient gave a GSTIN, else B2C. */
    supplyType: { type: String, enum: ["B2B", "B2C"], default: "B2C" },
    items: { type: [ItemSchema], default: [] },
    gstRate: { type: Number, required: true },
    isInterState: { type: Boolean, required: true },
    cgstRate: { type: Number, default: 0 },
    cgstAmount: { type: Number, default: 0 },
    sgstRate: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstRate: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    subTotal: { type: Number, required: true },
    totalTax: { type: Number, required: true },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true },
    amountInWords: { type: String, required: true },
    reverseCharge: { type: Boolean, default: false },
    notes: { type: String, default: "" },
    createdById: { type: Schema.Types.ObjectId, ref: "User", required: true },
    voidedAt: { type: Date, default: null },
    voidedById: { type: Schema.Types.ObjectId, ref: "User", default: null },
    voidReason: { type: String, default: "" },
  },
  { timestamps: true },
);

InvoiceSchema.index({ clientId: 1, invoiceDate: -1 });
InvoiceSchema.index({ invoiceDate: -1, status: 1 });
InvoiceSchema.index({ financialYear: 1, sequence: 1 }, { unique: true });
// At most one ACTIVE invoice per payment; a VOID one frees the payment for a new invoice.
InvoiceSchema.index(
  { paymentId: 1 },
  { unique: true, partialFilterExpression: { paymentId: { $type: "objectId" }, status: "ISSUED" } },
);
InvoiceSchema.index(
  { saleGroupId: 1 },
  { unique: true, partialFilterExpression: { saleGroupId: { $type: "objectId" }, status: "ISSUED" } },
);

export type InvoiceDoc = InferSchemaType<typeof InvoiceSchema> & { _id: mongoose.Types.ObjectId };
export const Invoice: Model<InvoiceDoc> =
  (mongoose.models.Invoice as Model<InvoiceDoc>) || mongoose.model<InvoiceDoc>("Invoice", InvoiceSchema);

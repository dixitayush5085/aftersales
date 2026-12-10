import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { GST_STATUSES, LIFECYCLE_STATUSES, TRACKS } from "@/types";

const ClientSchema = new Schema(
  {
    lmsLeadId: { type: String, required: true, unique: true, index: true },
    lmsSaleId: { type: String, default: null },
    name: { type: String, default: "" },
    mobile: { type: String, required: true, index: true },
    email: { type: String, default: "" },
    state: { type: String, default: "" },
    city: { type: String, default: "" },
    address: { type: String, default: "" },
    pincode: { type: String, default: "" },
    gstStatus: { type: String, enum: GST_STATUSES, default: "NO" },
    /** Total contract value, treated as GST-inclusive. Payments are tracked against it. */
    salesAmount: { type: Number, default: 0 },
    /** GST rate in percent applied to this client's contract and new payments. null = not configured. */
    gstRate: { type: Number, default: null, min: 0, max: 100 },
    saleDate: { type: Date, default: null },
    salesExecutiveId: { type: String, default: "" },
    influencerId: { type: String, default: "" },
    sourceCode: { type: String, default: "" },
    companyName: { type: String, default: "" },
    gstin: { type: String, default: "" },
    /** Raw plan string as sent by LMS (kept for compatibility). `track` is the canonical value. */
    planType: { type: String, default: "" },
    track: { type: String, enum: TRACKS, default: "all_platforms", index: true },
    /** LMS productPlan (BASIC | STANDARD | PREMIUM | ENTERPRISE), "" when unknown. */
    productPlan: { type: String, default: "" },
    /** Marketplaces sold per the LMS (amazon / flipkart / meesho). Empty = not reported (legacy). */
    platforms: { type: [String], default: [] },
    lifecycleStatus: {
      type: String,
      enum: LIFECYCLE_STATUSES,
      default: "active",
      index: true,
    },
    trackingToken: { type: String, required: true, unique: true, index: true },
    primaryAmId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    notes: { type: String, default: "" },
    customFields: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

ClientSchema.index({ lifecycleStatus: 1, primaryAmId: 1 });
ClientSchema.index({ track: 1, lifecycleStatus: 1 });

export type ClientDoc = InferSchemaType<typeof ClientSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const Client: Model<ClientDoc> =
  (mongoose.models.Client as Model<ClientDoc>) ||
  mongoose.model<ClientDoc>("Client", ClientSchema);

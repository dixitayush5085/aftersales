import crypto from "crypto";
import type { Types } from "mongoose";
import { Client } from "@/models/client";
import { Milestone, MilestoneTemplate, PlatformAccount } from "@/models/platform";
import { WebhookEvent } from "@/models/ops";
import { PLATFORMS } from "@/types";
import { dbConnect } from "@/lib/db";
import { parseLmsPlatforms, parseProductPlan, platformsForPlan, trackForPlatforms } from "@/lib/plan-platforms";
import { isTrack, normalizeTrack, platformsForTrack } from "@/lib/tracks";
import { Payment } from "@/models/payment";
import { round2, splitGross, validGstRate } from "@/lib/payments-math";

const DEFAULT_MILESTONES = [
  { key: "account", label: "Account creation", sortOrder: 0 },
  { key: "listing", label: "Marketplace listing", sortOrder: 1 },
  { key: "catalog", label: "Catalog / SEO", sortOrder: 2 },
  { key: "notes", label: "Notes / blockers", sortOrder: 3 },
];

export type LmsWebhookPayload = {
  event: "client.converted" | "client.rolled_back";
  occurredAt?: string;
  eventId?: string;
  /** Sent by lms-be (also as the x-idempotency-key header). Stable across retries of one conversion. */
  idempotencyKey?: string;
  lmsLeadId: string;
  lmsSaleId?: string | null;
  name?: string;
  mobile?: string;
  email?: string;
  state?: string;
  city?: string;
  address?: string;
  pincode?: string;
  gstStatus?: string;
  gstin?: string;
  companyName?: string;
  saleAmount?: number;
  salesAmount?: number;
  saleDate?: string;
  salesExecutiveId?: string;
  influencerId?: string;
  sourceCode?: string;
  planType?: string;
  /** Optional canonical track ("all_platforms" | "amazon_fba"). Wins over planType. */
  track?: string;
  /** Optional GST percent for this sale (e.g. 18). Leaves the client's rate alone when absent. */
  gstRate?: number;
  /** Optional amount already received at conversion. Recorded once as an opening payment. */
  amountPaid?: number;
  /** LMS product plan: BASIC | STANDARD | PREMIUM | ENTERPRISE. */
  productPlan?: string;
  /** Marketplaces sold: amazon | flipkart | meesho. Array or comma string. */
  platforms?: string[] | string;
  /** In the LMS this is the same platform slugs as `platforms` (not an After Sales track). */
  tracks?: string[] | string;
  /** LMS conversion coverage: single marketplace vs every marketplace. */
  platformScope?: "single" | "all" | string;
};

const SKIPPABLE = 2 * 60_000;

export function verifyLmsSignature(rawBody: string, header: string | null) {
  const secret = process.env.LMS_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const provided = header.replace(/^sha256=/i, "").trim();
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export type IngestResult =
  | { ok: true; duplicate?: boolean; retried?: boolean }
  | { ok: false; inFlight: true };

/**
 * Dedupe key, in order: x-idempotency-key header, body.idempotencyKey, body.eventId, then
 * event + lead + occurredAt. lms-be re-stamps `occurredAt` on every retry but keeps the same
 * idempotencyKey, so the key is what makes retries collapse into one event.
 */
export function eventKeyFor(payload: LmsWebhookPayload, headerKey?: string | null) {
  const pick = [headerKey, payload.idempotencyKey, payload.eventId].find(
    (v) => typeof v === "string" && v.trim(),
  );
  return pick ? `${payload.event}:${String(pick).trim()}` : `${payload.event}:${payload.lmsLeadId}:${payload.occurredAt ?? "na"}`;
}

export async function ingestLmsEvent(
  payload: LmsWebhookPayload,
  opts: { idempotencyKey?: string | null } = {},
): Promise<IngestResult> {
  await dbConnect();

  const eventId = eventKeyFor(payload, opts.idempotencyKey);
  let retried = false;

  try {
    await WebhookEvent.create({ eventId, event: payload.event, payload, status: "processing" });
  } catch (error: unknown) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const prior = await WebhookEvent.findOne({ eventId }).select("status updatedAt").lean();
    if (prior?.status === "processed") return { ok: true, duplicate: true };
    // A failed event (or one stuck "processing" after a crash) must be retryable, so claim it
    // atomically. Only one concurrent redelivery wins the claim.
    const stale = new Date(Date.now() - SKIPPABLE);
    const claimed = await WebhookEvent.findOneAndUpdate(
      { eventId, $or: [{ status: "failed" }, { status: "processing", updatedAt: { $lt: stale } }] },
      { $set: { status: "processing", error: "", payload } },
      { returnDocument: "after" },
    );
    if (!claimed) return prior?.status === "processing" ? { ok: false, inFlight: true } : { ok: true, duplicate: true };
    retried = true;
  }

  try {
    if (payload.event === "client.converted") {
      await upsertConvertedClient(payload);
    } else if (payload.event === "client.rolled_back") {
      await Client.updateOne(
        { lmsLeadId: payload.lmsLeadId },
        { $set: { lifecycleStatus: "rolled_back" } },
      );
    } else {
      throw new Error("Unknown event");
    }

    await WebhookEvent.updateOne({ eventId }, { $set: { status: "processed" } });
    return retried ? { ok: true, retried: true } : { ok: true };
  } catch (error) {
    await WebhookEvent.updateOne(
      { eventId },
      {
        $set: {
          status: "failed",
          error: error instanceof Error ? error.message : "ingest failed",
        },
      },
    );
    throw error;
  }
}

export async function upsertConvertedClient(payload: LmsWebhookPayload) {
  await dbConnect();

  const amount = Math.max(0, Number(payload.saleAmount ?? payload.salesAmount ?? 0) || 0);
  const saleDate = payload.saleDate ? new Date(payload.saleDate) : null;
  const validSaleDate = saleDate && !Number.isNaN(saleDate.getTime()) ? saleDate : null;
  const scopedPlatforms =
    String(payload.platformScope || "").toLowerCase() === "all"
      ? [...PLATFORMS]
      : parseLmsPlatforms(payload.platforms, payload.tracks);
  const lmsPlatforms = scopedPlatforms;
  const productPlan = parseProductPlan(payload.productPlan);
  const gstStatus = ["YES", "NO", "APPLIED", "APPLIED_THROUGH_US"].includes(
    String(payload.gstStatus),
  )
    ? payload.gstStatus
    : "NO";

  const existing = await Client.findOne({ lmsLeadId: payload.lmsLeadId });
  const trackingToken = existing?.trackingToken ?? crypto.randomBytes(24).toString("base64url");

  const snapshot = {
    lmsSaleId: payload.lmsSaleId ?? existing?.lmsSaleId ?? null,
    name: payload.name ?? existing?.name ?? "",
    mobile: payload.mobile ?? existing?.mobile ?? "",
    email: payload.email || existing?.email || "",
    state: payload.state || existing?.state || "",
    city: payload.city || existing?.city || "",
    address: payload.address || existing?.address || "",
    pincode: payload.pincode || existing?.pincode || "",
    gstStatus,
    ...(payload.gstin
      ? { gstin: String(payload.gstin).trim().toUpperCase() }
      : existing?.gstin
        ? { gstin: existing.gstin }
        : {}),
    ...(payload.companyName
      ? { companyName: String(payload.companyName).trim() }
      : existing?.companyName
        ? { companyName: existing.companyName }
        : {}),
    // A replay must not replace a contract amount already stored for this client.
    ...(existing ? {} : { salesAmount: amount }),
    saleDate: validSaleDate ?? existing?.saleDate ?? null,
    salesExecutiveId: payload.salesExecutiveId ?? existing?.salesExecutiveId ?? "",
    influencerId: payload.influencerId ?? existing?.influencerId ?? "",
    sourceCode: payload.sourceCode ?? existing?.sourceCode ?? "",
    planType: payload.planType ?? existing?.planType ?? "",
    // Track: explicit canonical `track` > LMS platform selection > legacy planType / stored value.
    track: isTrack(payload.track)
      ? payload.track
      : lmsPlatforms
        ? trackForPlatforms(lmsPlatforms)
        : normalizeTrack(payload.track || payload.planType || existing?.track || existing?.planType),
    ...(productPlan ? { productPlan } : {}),
    ...(lmsPlatforms ? { platforms: lmsPlatforms } : {}),
    ...(validGstRate(Number(payload.gstRate)) && payload.gstRate !== undefined && payload.gstRate !== null
      ? { gstRate: Number(payload.gstRate) }
      : {}),
    lifecycleStatus: "active" as const,
    trackingToken,
  };

  const client = await Client.findOneAndUpdate(
    { lmsLeadId: payload.lmsLeadId },
    {
      $set: snapshot,
      $setOnInsert: {
        lmsLeadId: payload.lmsLeadId,
        primaryAmId: null,
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  if (!client) return;

  await recordOpeningPayment(client, payload);

  // Platform access: the LMS selection wins; otherwise fall back to the track / legacy plan.
  const explicit = lmsPlatforms !== null;
  const included = new Set(
    lmsPlatforms ??
      (isTrack(payload.track)
        ? platformsForTrack(normalizeTrack(client.track))
        : platformsForPlan(client.planType || client.track)),
  );
  const templates = await MilestoneTemplate.find().sort({ sortOrder: 1 }).lean();
  for (const platform of PLATFORMS) {
    const status = included.has(platform) ? "open" : "na";
    const account = await PlatformAccount.findOneAndUpdate(
      { clientId: client._id, platform },
      {
        $setOnInsert: { clientId: client._id, platform, status },
      },
      { upsert: true, returnDocument: "after" },
    );
    // Re-delivery with a changed selection: reopen a platform that was "na", and close one that
    // was untouched ("open" with every milestone still pending). Anything with progress is kept.
    if (explicit && included.has(platform) && account.status === "na") {
      await PlatformAccount.updateOne({ _id: account._id }, { $set: { status: "open" } });
    } else if (explicit && !included.has(platform) && account.status === "open") {
      const touched = await Milestone.countDocuments({ platformAccountId: account._id, status: { $ne: "pending" } });
      if (!touched) await PlatformAccount.updateOne({ _id: account._id }, { $set: { status: "na" } });
    }
    const existingMs = await Milestone.countDocuments({ platformAccountId: account._id });
    if (existingMs > 0) continue;

    const forPlatform = templates.filter((t) => t.platform === platform);
    const rows = forPlatform.length
      ? forPlatform
      : DEFAULT_MILESTONES.map((m) => ({ ...m, platform }));
    await Milestone.insertMany(
      rows.map((m) => ({
        platformAccountId: account._id,
        key: m.key,
        label: m.label,
        sortOrder: m.sortOrder,
        status: "pending",
      })),
    );
  }
}

/**
 * LMS may report money already received. Record it once as an opening payment so
 * redelivered webhooks never double-count (unique index on clientId + source "lms").
 */
async function recordOpeningPayment(
  client: { _id: Types.ObjectId; gstRate?: number | null; saleDate?: Date | null },
  payload: LmsWebhookPayload,
) {
  const raw = Number(payload.amountPaid ?? 0);
  const amount = Number.isFinite(raw) ? round2(raw) : 0;
  if (!(amount > 0)) return;
  const rate = typeof client.gstRate === "number" ? client.gstRate : null;
  const split = splitGross(amount, rate ? "included" : "none", rate);
  const paidAt = client.saleDate ?? new Date();
  try {
    await Payment.updateOne(
      { clientId: client._id, source: "lms" },
    {
      $setOnInsert: {
        clientId: client._id,
        source: "lms",
        amount,
        paidAt,
        mode: "other",
        notes: "Received at LMS conversion",
        gstTreatment: rate ? "included" : "none",
        gstRate: split.rate,
        taxableAmount: split.taxable,
        gstAmount: split.gst,
        recordedById: null,
      },
    },
    { upsert: true },
    );
  } catch (error) {
    // Two simultaneous deliveries both tried to insert the opening payment; one already won.
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

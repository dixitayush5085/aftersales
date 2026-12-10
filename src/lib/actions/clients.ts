"use server";

import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { logClientActivity } from "@/lib/activity";
import { isTrack, normalizeTrack, platformsForTrack, trackOf } from "@/lib/tracks";
import { istParts } from "@/lib/ist-date";
import { clientProofUrl } from "@/lib/proof";
import { round2, validGstRate } from "@/lib/payments-math";
import { linePricing } from "@/lib/inventory-math";
import { decryptSecret, encryptSecret, secretHint } from "@/lib/secret-box";
import {
  assertCanAccessClient,
  assignableSpecialistIds,
  canAssignClients,
  requireUser,
  trackScopeFor,
} from "@/lib/rbac";
import { Client } from "@/models/client";
import { Assignment, InventoryItem, SaleLog, StockMovement, Target } from "@/models/ops";
import { Milestone, PlatformAccount } from "@/models/platform";
import { User } from "@/models/user";
import {
  GST_STATUSES,
  PLATFORM_LABELS,
  PLATFORMS,
  type MilestoneStatus,
  type Platform,
  type PlatformStatus,
} from "@/types";

export async function assignPrimaryAm(clientId: string, amId: string) {
  const user = await requireUser();
  if (!(await canAssignClients(user.role))) throw new Error("Forbidden");
  await dbConnect();

  const allowed = await assignableSpecialistIds(user);
  if (allowed !== "all" && !allowed.includes(String(amId))) {
    throw new Error("You can only assign an Account Specialist on your team");
  }

  const am = await User.findOne({
    _id: amId,
    role: "ACCOUNT_SPECIALIST",
    isActive: true,
  });
  if (!am) throw new Error("Account Specialist not found");

  const client = await Client.findById(clientId);
  if (!client || client.lifecycleStatus !== "active") throw new Error("Client not found");

  // The assigner and the assignee must both be allowed to work this client's track.
  const clientTrack = trackOf(client);
  const assignerScope = await trackScopeFor(user);
  if (assignerScope && assignerScope !== clientTrack) throw new Error("Client is outside your track");
  if (am.track && am.track !== clientTrack) {
    throw new Error(`${am.name} works on a different track`);
  }

  client.primaryAmId = new Types.ObjectId(amId);
  await client.save();

  await Assignment.findOneAndUpdate(
    { clientId: client._id, kind: "primary" },
    { $set: { userId: am._id, kind: "primary" } },
    { upsert: true },
  );

  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "status",
    message: `Assigned to ${am.name}`,
    meta: { amId },
  });

  revalidatePath("/inbox");
  revalidatePath("/clients");
  refreshClient(clientId);
}

export async function updateClientExtras(
  clientId: string,
  data: {
    companyName?: string;
    gstin?: string;
    planType?: string;
    /** Percent, or null to clear. */
    gstRate?: number | null;
    gstStatus?: string;
    notes?: string;
    address?: string;
    state?: string;
    city?: string;
    pincode?: string;
    customFields?: Record<string, string>;
  },
) {
  const user = await requireUser();
  await assertCanAccessClient(user, clientId);
  await dbConnect();

  // Track change: only when the canonical track actually differs. Re-saving a legacy
  // planType (e.g. "flipkart") with no real change leaves the client's platforms alone.
  let nextTrack: ReturnType<typeof normalizeTrack> | null = null;
  if (data.planType !== undefined) {
    const current = await Client.findById(clientId).select("track planType").lean();
    const requested = normalizeTrack(data.planType);
    if (current && requested !== trackOf(current)) {
      const scope = await trackScopeFor(user);
      if (scope && scope !== requested) {
        throw new Error("You can only move clients within your own track");
      }
      nextTrack = requested;
    }
  }

  const { canSeeColumn } = await import("@/lib/columns");
  const canEditGst = data.gstRate !== undefined && (await canSeeColumn(user.role, "planAmount"));

  const set: Record<string, unknown> = {
    ...(data.companyName !== undefined ? { companyName: data.companyName } : {}),
    ...(data.gstin !== undefined ? { gstin: data.gstin } : {}),
    ...(nextTrack ? { planType: nextTrack, track: nextTrack } : {}),
    ...(canEditGst && (data.gstRate === null || (data.gstRate !== undefined && validGstRate(data.gstRate)))
      ? { gstRate: data.gstRate }
      : {}),
    ...(data.gstStatus && (GST_STATUSES as readonly string[]).includes(data.gstStatus)
      ? { gstStatus: data.gstStatus }
      : {}),
    ...(data.notes !== undefined ? { notes: data.notes } : {}),
    ...(data.address !== undefined ? { address: data.address } : {}),
    ...(data.state !== undefined ? { state: data.state } : {}),
    ...(data.city !== undefined ? { city: data.city } : {}),
    ...(data.pincode !== undefined ? { pincode: data.pincode } : {}),
  };
  if (data.customFields) {
    const { columnsForRole } = await import("@/lib/columns");
    const allowed = new Set(
      (await columnsForRole(user.role)).filter((col) => col.kind === "custom").map((col) => col.key),
    );
    for (const [key, value] of Object.entries(data.customFields)) {
      if (allowed.has(key)) set[`customFields.${key}`] = value;
    }
  }
  await Client.updateOne({ _id: clientId }, { $set: set });
  let profileMessage = "Updated business profile";
  if (nextTrack) {
    const included = new Set(platformsForTrack(nextTrack));
    const skipped: string[] = [];
    for (const platform of PLATFORMS) {
      const existing = await PlatformAccount.findOne({
        clientId: new Types.ObjectId(clientId),
        platform,
      });
      const nextStatus = included.has(platform)
        ? existing && existing.status !== "na"
          ? existing.status
          : "open"
        : "na";
      if (!included.has(platform)) skipped.push(PLATFORM_LABELS[platform]);
      // Status only. Milestones, seller login, and encrypted credentials stay as they are.
      await PlatformAccount.updateOne(
        { clientId: new Types.ObjectId(clientId), platform },
        {
          $set: { status: nextStatus },
          $setOnInsert: { clientId: new Types.ObjectId(clientId), platform },
        },
        { upsert: true },
      );
    }
    if (skipped.length) {
      profileMessage = `Updated business profile. Marked ${skipped.join(", ")} as not needed`;
    }
  }
  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "profile",
    message: profileMessage,
  });
  refreshClient(clientId);
}

export async function updatePlatformStatus(accountId: string, status: PlatformStatus) {
  const user = await requireUser();
  await dbConnect();
  const account = await PlatformAccount.findById(accountId);
  if (!account) throw new Error("Not found");
  await assertCanAccessClient(user, String(account.clientId));
  account.status = status;
  await account.save();
  await logClientActivity({
    clientId: String(account.clientId),
    actorId: user.id,
    kind: "status",
    message: `Set ${account.platform} to ${status}`,
  });
  refreshClient(String(account.clientId));
}

export async function updateMilestone(
  milestoneId: string,
  data: { status?: MilestoneStatus; notes?: string },
) {
  const user = await requireUser();
  await dbConnect();
  const milestone = await Milestone.findById(milestoneId);
  if (!milestone) throw new Error("Not found");
  const account = await PlatformAccount.findById(milestone.platformAccountId);
  if (!account) throw new Error("Not found");
  await assertCanAccessClient(user, String(account.clientId));
  if (data.status) milestone.status = data.status;
  if (data.notes !== undefined) milestone.notes = data.notes;
  await milestone.save();
  await logClientActivity({
    clientId: String(account.clientId),
    actorId: user.id,
    kind: data.notes !== undefined && !data.status ? "note" : "status",
    message: data.status
      ? `${milestone.label}: ${data.status}`
      : `${milestone.label} notes updated`,
  });
  refreshClient(String(account.clientId));
}

export async function listAssignableAms() {
  const user = await requireUser();
  if (!(await canAssignClients(user.role))) return [];
  await dbConnect();

  const allowed = await assignableSpecialistIds(user);
  const filter: Record<string, unknown> = { role: "ACCOUNT_SPECIALIST", isActive: true };
  if (allowed !== "all") {
    filter._id = { $in: allowed.map((id) => new Types.ObjectId(id)) };
  }

  const ams = await User.find(filter).select("name email track").sort({ name: 1 }).lean();
  return ams.map((a) => ({
    id: String(a._id),
    name: a.name,
    email: a.email,
    track: isTrack(a.track) ? a.track : null,
  }));
}

export async function saveSellerCredentials(
  accountId: string,
  data: { sellerLogin: string; password?: string },
) {
  const user = await requireUser();
  await dbConnect();
  const account = await PlatformAccount.findById(accountId);
  if (!account) throw new Error("Not found");
  await assertCanAccessClient(user, String(account.clientId));
  account.sellerLogin = data.sellerLogin.trim();
  const password = data.password?.trim();
  if (password) {
    account.credentialEnc = encryptSecret(password);
    account.credentialHint = secretHint(password);
    account.credentialUpdatedAt = new Date();
  }
  await account.save();
  await logClientActivity({
    clientId: String(account.clientId),
    actorId: user.id,
    kind: "credential",
    message: `Updated ${account.platform} seller login`,
  });
  refreshClient(String(account.clientId));
}

export async function saveCatalogNotes(accountId: string, notes: string) {
  const user = await requireUser();
  await dbConnect();
  const account = await PlatformAccount.findById(accountId);
  if (!account) throw new Error("Not found");
  await assertCanAccessClient(user, String(account.clientId));
  account.catalogNotes = notes;
  await account.save();
  await logClientActivity({
    clientId: String(account.clientId),
    actorId: user.id,
    kind: "note",
    message: `Updated ${PLATFORM_LABELS[account.platform as Platform]} catalog / SEO notes`,
  });
  refreshClient(String(account.clientId));
}

export async function revealSellerPassword(accountId: string) {
  const user = await requireUser();
  await dbConnect();
  const account = await PlatformAccount.findById(accountId);
  if (!account) throw new Error("Not found");
  await assertCanAccessClient(user, String(account.clientId));
  if (!account.credentialEnc) throw new Error("No password saved");
  return decryptSecret(account.credentialEnc);
}

/**
 * Log a sale. With `itemId` the sale is priced from, and deducted from, that SKU:
 *  - stock is taken with ONE conditional update (`remaining >= units`, item active, same
 *    client) so concurrent sales can never push it negative or oversell;
 *  - `amount` defaults to the SKU's GST-inclusive line total but may be overridden
 *    (discount / negotiated price);
 *  - if saving the sale then fails, the units are put back.
 * Without `itemId` it behaves as before (free-text SKU, no stock effect).
 */
export async function logClientSale(
  clientId: string,
  data: {
    amount?: number;
    units: number;
    itemId?: string;
    sku?: string;
    notes: string;
    proofUrl?: string;
  },
) {
  const user = await requireUser();
  await assertCanAccessClient(user, clientId);
  await dbConnect();
  const proofUrl = clientProofUrl(clientId, data.proofUrl);
  const notes = (data.notes || "").trim();
  const now = new Date();

  if (data.itemId) {
    if (!Types.ObjectId.isValid(data.itemId)) throw new Error("Choose a SKU");
    const units = Number(data.units);
    if (!Number.isInteger(units) || units < 1) throw new Error("Units must be a whole number, at least 1");

    // Atomic claim of stock.
    const item = await InventoryItem.findOneAndUpdate(
      {
        _id: data.itemId,
        clientId: new Types.ObjectId(clientId),
        isActive: true,
        remaining: { $gte: units },
      },
      { $inc: { remaining: -units }, $set: { lastMovementAt: now } },
      { returnDocument: "after" },
    );
    if (!item) {
      const current = await InventoryItem.findOne({ _id: data.itemId, clientId }).select("remaining isActive sku").lean();
      if (!current || !current.isActive) throw new Error("That SKU is not available");
      if (current.remaining <= 0) throw new Error(`${current.sku ?? "SKU"} is out of stock`);
      throw new Error(`Only ${current.remaining} in stock for ${current.sku ?? "this SKU"}`);
    }

    const pricing = linePricing(item.basePricePaise, item.gstRate, units);
    const amount = data.amount && data.amount > 0 ? round2(data.amount) : pricing.total;
    if (amount <= 0) throw new Error("Sale amount is required");

    let sale;
    try {
      sale = await SaleLog.create({
        clientId,
        userId: user.id,
        amount,
        units,
        itemId: item._id,
        source: "client_stock",
        sku: item.sku ?? "",
        unitBasePricePaise: item.basePricePaise,
        gstRate: item.gstRate,
        notes,
        proofUrl,
        soldAt: now,
      });
    } catch (error) {
      await InventoryItem.updateOne({ _id: item._id }, { $inc: { remaining: units } });
      throw error;
    }
    await StockMovement.create({
      itemId: item._id,
      clientId,
      type: "sale",
      delta: -units,
      balanceAfter: item.remaining,
      refId: sale._id,
      actorId: user.id,
      at: now,
    });
    await logClientActivity({
      clientId,
      actorId: user.id,
      kind: "sale",
      message: `Logged sale ${formatQuiet(amount)} · ${units} × ${item.sku ?? item.name}`,
    });
    refreshClient(clientId);
    revalidatePath("/");
    revalidatePath("/inventory");
    return;
  }

  if (!data.amount || data.amount <= 0) throw new Error("Sale amount is required");
  const sku = (data.sku || "").trim();
  await SaleLog.create({
    clientId,
    userId: user.id,
    amount: data.amount,
    units: Math.max(0, data.units || 0),
    sku,
    notes,
    proofUrl,
    soldAt: now,
  });
  await logClientActivity({
    clientId,
    actorId: user.id,
    kind: "sale",
    message: sku
      ? `Logged sale ${formatQuiet(data.amount)} · SKU ${sku}`
      : `Logged sale ${formatQuiet(data.amount)}`,
  });
  refreshClient(clientId);
  revalidatePath("/");
}

export async function addClientNote(clientId: string, message: string, kind: "note" | "health" | "ads") {
  const user = await requireUser();
  await assertCanAccessClient(user, clientId);
  const text = message.trim();
  if (!text) throw new Error("Write a note");
  await logClientActivity({ clientId, actorId: user.id, kind, message: text });
  refreshClient(clientId);
}

export async function setMyMonthlyTarget(amount: number) {
  const user = await requireUser();
  if (amount < 0) throw new Error("Target cannot be negative");
  const { year, month } = istParts();
  await dbConnect();
  await Target.findOneAndUpdate(
    { userId: new Types.ObjectId(user.id), year, month },
    { $set: { amount } },
    { upsert: true },
  );
  revalidatePath("/");
}

function formatQuiet(amount: number) {
  return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
}

function refreshClient(clientId: string) {
  revalidatePath(`/clients/${clientId}`, "layout");
}

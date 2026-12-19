import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { canSeeColumn, columnsForRole } from "@/lib/columns";
import { milestoneProgress } from "@/lib/progress";
import {
  canAssignClients,
  canSeeRolledBack,
  clientMatchFor,
  effectiveTrack,
  visibleUserIds,
  type SessionUser,
} from "@/lib/rbac";
import { ClientActivity } from "@/models/activity";
import { Client } from "@/models/client";
import { InventoryItem, SaleLog, Target } from "@/models/ops";
import { Invoice } from "@/models/billing";
import { Payment } from "@/models/payment";
import { fromPaise, summarizePayments, toPaise } from "@/lib/payments-math";
import { User } from "@/models/user";
import { Milestone, PlatformAccount } from "@/models/platform";
import { idString } from "@/lib/utils";
import {
  normalizeRole,
  TRACKS,
  type ClientColumn,
  type Platform,
  type PlatformStatus,
  type PaymentStatus,
  type Role,
  type Track,
} from "@/types";
import { trackOf } from "@/lib/tracks";
import { getPaymentRollup } from "@/lib/queries/payments";
import {
  clampPeriodForRole,
  istDateKey,
  istMonthRange,
  periodFilter,
  periodKey,
  periodLabel,
  type Period,
} from "@/lib/ist-date";

export type ClientListItem = {
  id: string;
  name: string;
  mobile: string;
  email: string;
  state: string;
  city: string;
  gstStatus: string;
  salesAmount: number | null;
  pending: number | null;
  paymentStatus: PaymentStatus | null;
  saleDate: string | null;
  sourceCode: string;
  companyName: string;
  lifecycleStatus: string;
  track: Track;
  /** LMS plan and marketplaces sold; empty on legacy clients. */
  productPlan: string;
  soldPlatforms: string[];
  primaryAmId: string;
  primaryAmName: string;
  createdAt: string;
  customFields: Record<string, string>;
  platforms: { platform: Platform; status: PlatformStatus }[];
};

function asCustomFields(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      entry == null ? "" : String(entry),
    ]),
  );
}

const PAGE_SIZE = 25;

export async function listClients(opts: {
  user: SessionUser;
  page?: number;
  q?: string;
  unassignedOnly?: boolean;
  /** Optional track filter. Ignored when the user is already scoped to a track. */
  track?: string | null;
}) {
  await dbConnect();
  const page = Math.max(1, opts.page ?? 1);
  const [match, visibleCols] = await Promise.all([
    clientMatchFor(opts.user, opts.track),
    columnsForRole(opts.user.role),
  ]);
  const show = new Set(visibleCols.map((col) => col.key));
  const canAmount = show.has("planAmount");
  const filter: Record<string, unknown> = { ...match };

  if (opts.unassignedOnly) {
    filter.lifecycleStatus = "active";
    filter.primaryAmId = null;
  }

  if (opts.q?.trim()) {
    const q = opts.q.trim();
    const search = {
      $or: [
        { name: { $regex: q, $options: "i" } },
        { mobile: { $regex: q, $options: "i" } },
        { companyName: { $regex: q, $options: "i" } },
        { email: { $regex: q, $options: "i" } },
      ],
    };
    const existingAnd = Array.isArray(filter.$and) ? filter.$and : [];
    filter.$and = [...existingAnd, search];
  }

  const [total, rows] = await Promise.all([
    Client.countDocuments(filter as never),
    Client.find(filter as never)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
  ]);

  const amIds = rows
    .map((r) => r.primaryAmId)
    .filter(Boolean)
    .map((id) => new Types.ObjectId(String(id)));
  const ams = amIds.length
    ? await User.find({ _id: { $in: amIds } }).select("name").lean()
    : [];
  const amMap = new Map(ams.map((a) => [String(a._id), a.name]));

  const clientIds = rows.map((r) => r._id);
  const paidRows = canAmount && clientIds.length
    ? await Payment.aggregate<{ _id: Types.ObjectId; paid: number }>([
        { $match: { clientId: { $in: clientIds }, voidedAt: null } },
        { $group: { _id: "$clientId", paid: { $sum: "$amount" } } },
      ])
    : [];
  const paidBy = new Map(paidRows.map((row) => [String(row._id), Number(row.paid ?? 0)]));
  const platforms = show.has("platforms")
    ? await PlatformAccount.find({ clientId: { $in: clientIds } }).lean()
    : [];
  const byClient = new Map<string, { platform: Platform; status: PlatformStatus }[]>();
  for (const p of platforms) {
    const key = String(p.clientId);
    const list = byClient.get(key) ?? [];
    list.push({ platform: p.platform as Platform, status: p.status as PlatformStatus });
    byClient.set(key, list);
  }

  const items: ClientListItem[] = rows.map((r) => ({
    id: idString(r._id),
    name: r.name || "Unnamed",
    mobile: show.has("contact") ? r.mobile : "",
    email: show.has("contact") ? r.email || "" : "",
    state: show.has("state") ? r.state || "" : "",
    city: show.has("city") ? r.city || "" : "",
    gstStatus: r.gstStatus,
    salesAmount: canAmount ? r.salesAmount ?? 0 : null,
    pending: canAmount ? summarizePayments(Number(r.salesAmount ?? 0), [{ amount: paidBy.get(String(r._id)) ?? 0 }]).pending : null,
    paymentStatus: canAmount
      ? summarizePayments(Number(r.salesAmount ?? 0), [{ amount: paidBy.get(String(r._id)) ?? 0 }]).status
      : null,
    saleDate: show.has("saleDate") && r.saleDate ? new Date(r.saleDate).toISOString() : null,
    sourceCode: show.has("sourceCode") ? r.sourceCode || "" : "",
    companyName: r.companyName || "",
    lifecycleStatus: r.lifecycleStatus,
    track: trackOf(r),
    productPlan: r.productPlan || "",
    soldPlatforms: Array.isArray(r.platforms) ? [...r.platforms] : [],
    primaryAmId: r.primaryAmId ? String(r.primaryAmId) : "",
    primaryAmName: show.has("owner") && r.primaryAmId ? amMap.get(String(r.primaryAmId)) || "" : "",
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : "",
    customFields: (() => {
      const raw = asCustomFields((r as { customFields?: unknown }).customFields);
      return Object.fromEntries(
        visibleCols
          .filter((col) => col.kind === "custom")
          .map((col) => [col.key, raw[col.key] ?? ""]),
      );
    })(),
    platforms: byClient.get(String(r._id)) ?? [],
  }));

  return {
    items,
    page,
    pageSize: PAGE_SIZE,
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export async function getDashboard(user: SessionUser, opts: { track?: string | null } = {}) {
  await dbConnect();
  const track = await effectiveTrack(user, opts.track);
  const trackFilter = track ? { track } : {};
  const [match, scopeMatch] = await Promise.all([
    clientMatchFor(user, opts.track),
    clientMatchFor(user),
  ]);
  const canInbox = await canAssignClients(user.role);
  const canRolled = await canSeeRolledBack(user.role);
  const canAmount = await canSeeColumn(user.role, "planAmount");

  const [active, unassignedCount, rolledBack] = await Promise.all([
    Client.countDocuments({ ...match, lifecycleStatus: "active" } as never),
    canInbox
      ? Client.countDocuments({ lifecycleStatus: "active", primaryAmId: null, ...trackFilter })
      : Promise.resolve(0),
    canRolled
      ? Client.countDocuments({ lifecycleStatus: "rolled_back", ...trackFilter })
      : Promise.resolve(0),
  ]);

  const unassigned = canInbox
    ? await Client.find({ lifecycleStatus: "active", primaryAmId: null, ...trackFilter })
        .sort({ createdAt: -1 })
        .limit(6)
        .select(
          canAmount
            ? "name companyName mobile createdAt salesAmount track planType"
            : "name companyName mobile createdAt track planType",
        )
        .lean()
    : [];

  const recent = await Client.find({ ...match, lifecycleStatus: "active" } as never)
    .sort({ createdAt: -1 })
    .limit(6)
    .select("name companyName mobile createdAt primaryAmId track planType")
    .lean();

  const scoped = await Client.find({ ...match, lifecycleStatus: "active" } as never)
    .select("_id")
    .lean();
  const scopedIds = scoped.map((c) => c._id);
  const accounts = await PlatformAccount.find({
    clientId: { $in: scopedIds },
    status: { $ne: "na" },
  })
    .select("clientId platform status")
    .lean();
  const accountMap = new Map(accounts.map((a) => [String(a._id), a]));
  const accountIds = accounts.map((a) => a._id);
  const [blocked, openSteps] = await Promise.all([
    Milestone.find({
      platformAccountId: { $in: accountIds },
      status: "blocked",
    })
      .sort({ updatedAt: -1 })
      .limit(8)
      .lean(),
    accountIds.length
      ? Milestone.countDocuments({
          platformAccountId: { $in: accountIds },
          status: { $in: ["pending", "in_progress", "blocked"] },
        })
      : Promise.resolve(0),
  ]);
  const blockedClientIds = [
    ...new Set(
      blocked
        .map((m) => accountMap.get(String(m.platformAccountId)))
        .filter(Boolean)
        .map((account) => String(account!.clientId)),
    ),
  ];
  const blockedClients = blockedClientIds.length
    ? await Client.find({ _id: { $in: blockedClientIds } }).select("name companyName").lean()
    : [];
  const visibleMap = new Map(blockedClients.map((c) => [String(c._id), c]));

  // Current month in IST, bounded on both ends.
  const range = istMonthRange();
  const scopeIds = await visibleUserIds(user);
  const targetFilter: Record<string, unknown> = {
    year: range.year,
    month: range.month,
  };
  if (scopeIds !== "all") {
    targetFilter.userId = { $in: scopeIds.map((id) => new Types.ObjectId(id)) };
  }
  const [targets, achieved] = await Promise.all([
    Target.find(targetFilter).select("userId amount").lean(),
    scopedIds.length
      ? SaleLog.aggregate([
          { $match: { clientId: { $in: scopedIds }, soldAt: { $gte: range.start, $lt: range.end } } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ])
      : Promise.resolve([]),
  ]);
  const trackRows = await Client.aggregate<{ _id: string | null; count: number }>([
    { $match: { ...scopeMatch, lifecycleStatus: "active" } },
    { $group: { _id: "$track", count: { $sum: 1 } } },
  ]);
  const byTrack = Object.fromEntries(TRACKS.map((t) => [t, 0])) as Record<Track, number>;
  for (const row of trackRows) {
    // Rows without a stored track (not yet backfilled) count as All Platforms.
    const key = (TRACKS as readonly string[]).includes(String(row._id)) ? (row._id as Track) : "all_platforms";
    byTrack[key] += row.count;
  }
  const payments = canAmount ? await getPaymentRollup(scopedIds, range) : null;
  const personal = targets.find((row) => String(row.userId) === user.id);
  const rolledTarget = targets.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

  return {
    track,
    byTrack,
    payments,
    counts: { active, unassigned: unassignedCount, rolledBack, openSteps },
    target: {
      amount: rolledTarget,
      personal: Number(personal?.amount ?? 0),
      achieved: Number(achieved[0]?.total ?? 0),
      monthLabel: range.label,
      monthKey: range.key,
      scopeLabel:
        user.role === "ADMIN"
          ? "All active clients"
          : user.role === "MANAGER"
            ? "You and your Account Specialists"
            : "Clients assigned to you",
    },
    unassigned: unassigned.map((c) => ({
      id: idString(c._id),
      title: c.companyName || c.name || c.mobile,
      mobile: c.mobile,
      createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : "",
      track: trackOf(c),
      salesAmount: canAmount ? c.salesAmount ?? 0 : null,
    })),
    recent: recent.map((c) => ({
      id: idString(c._id),
      title: c.companyName || c.name || c.mobile,
      mobile: c.mobile,
      createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : "",
      track: trackOf(c),
    })),
    blocked: blocked.map((m) => {
      const account = accountMap.get(String(m.platformAccountId));
      const client = account ? visibleMap.get(String(account.clientId)) : null;
      return {
        id: idString(m._id),
        label: m.label,
        clientId: account ? String(account.clientId) : "",
        clientTitle: client ? client.companyName || client.name || "Client" : "Client",
        platform: (account?.platform as Platform) || "amazon",
      };
    }),
  };
}

export async function getClientShell(clientId: string) {
  await dbConnect();
  const client = await Client.findById(clientId)
    .select("name companyName planType track productPlan platforms lifecycleStatus trackingToken")
    .lean();
  if (!client) return null;
  const platforms = await PlatformAccount.find({ clientId: client._id }).select("status").lean();
  const milestones = await Milestone.find({
    platformAccountId: { $in: platforms.map((p) => p._id) },
  })
    .select("status platformAccountId")
    .lean();
  const byAccount = new Map<string, { status: string }[]>();
  for (const milestone of milestones) {
    const key = String(milestone.platformAccountId);
    const list = byAccount.get(key) ?? [];
    list.push(milestone);
    byAccount.set(key, list);
  }
  return {
    id: idString(client._id),
    name: client.name || "",
    companyName: client.companyName || "",
    planType: client.planType || "",
    track: trackOf(client),
    productPlan: client.productPlan || "",
    soldPlatforms: Array.isArray(client.platforms) ? [...client.platforms] : [],
    lifecycleStatus: client.lifecycleStatus,
    trackingToken: client.trackingToken,
    progress: milestoneProgress(
      platforms.map((platform) => ({
        status: platform.status as PlatformStatus,
        milestones: byAccount.get(String(platform._id)) ?? [],
      })),
    ),
  };
}

export async function getClientOverview(clientId: string, role?: Role) {
  await dbConnect();
  const client = await Client.findById(clientId).lean();
  if (!client) return null;

  const [platforms, am, visible] = await Promise.all([
    PlatformAccount.find({ clientId: client._id }).lean(),
    client.primaryAmId ? User.findById(client.primaryAmId).select("name email").lean() : null,
    role ? columnsForRole(role) : Promise.resolve([] as ClientColumn[]),
  ]);
  const see = (key: string) => !role || visible.some((col) => col.key === key);
  const customFields = asCustomFields((client as { customFields?: unknown }).customFields);
  const customColumns = visible.filter((col) => col.kind === "custom");

  const milestones = await Milestone.find({
    platformAccountId: { $in: platforms.map((p) => p._id) },
  })
    .sort({ sortOrder: 1 })
    .lean();

  return {
    visibleKeys: visible.map((col) => col.key),
    customColumns,
    client: {
      id: idString(client._id),
      lmsLeadId: client.lmsLeadId,
      name: client.name || "",
      mobile: see("contact") ? client.mobile : "",
      email: see("contact") ? client.email || "" : "",
      state: see("state") ? client.state || "" : "",
      city: see("city") ? client.city || "" : "",
      address: client.address || "",
      pincode: client.pincode || "",
      gstStatus: client.gstStatus,
      gstRate: typeof client.gstRate === "number" ? client.gstRate : null,
      salesAmount: see("planAmount") ? client.salesAmount ?? 0 : null,
      saleDate: see("saleDate") && client.saleDate ? new Date(client.saleDate).toISOString() : null,
      companyName: client.companyName || "",
      gstin: client.gstin || "",
      planType: client.planType || "",
      track: trackOf(client),
      notes: client.notes || "",
      lifecycleStatus: client.lifecycleStatus,
      trackingToken: client.trackingToken,
      primaryAmId: client.primaryAmId ? String(client.primaryAmId) : "",
      primaryAmName: see("owner") ? am?.name || "" : "",
      sourceCode: see("sourceCode") ? client.sourceCode || "" : "",
      customFields: Object.fromEntries(
        customColumns.map((col) => [col.key, customFields[col.key] ?? ""]),
      ),
    },
    platforms: platforms.map((p) => ({
      id: idString(p._id),
      platform: p.platform as Platform,
      status: p.status as PlatformStatus,
      assigneeId: p.assigneeId ? String(p.assigneeId) : "",
      sellerLogin: p.sellerLogin || "",
      credentialHint: p.credentialHint || "",
      credentialUpdatedAt: p.credentialUpdatedAt
        ? new Date(p.credentialUpdatedAt).toISOString()
        : null,
      catalogNotes: p.catalogNotes || "",
      milestones: milestones
        .filter((m) => String(m.platformAccountId) === String(p._id))
        .map((m) => ({
          id: idString(m._id),
          key: m.key,
          label: m.label,
          status: m.status,
          notes: m.notes || "",
        })),
    })),
    progress: milestoneProgress(
      platforms.map((p) => ({
        status: p.status as PlatformStatus,
        milestones: milestones.filter((m) => String(m.platformAccountId) === String(p._id)),
      })),
    ),
  };
}

const HISTORY_PAGE_SIZE = 50;

export async function listClientSales(
  clientId: string,
  opts: { period: Period; page?: number; role: Role },
) {
  await dbConnect();
  // Enforced here as well as in the page, so no caller can skip the clamp.
  const period = clampPeriodForRole(opts.period, opts.role);
  const page = Math.max(1, opts.page ?? 1);
  const clientObjectId = new Types.ObjectId(clientId);
  const filter = { clientId: clientObjectId, voidedAt: null, ...periodFilter("soldAt", period) };
  const [rows, sum] = await Promise.all([
    SaleLog.find(filter).sort({ soldAt: -1 }).lean(),
    SaleLog.aggregate([
      { $match: filter },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
  ]);
  const actors = await User.find({
    _id: { $in: rows.map((row) => row.userId).filter(Boolean) },
  })
    .select("name role")
    .lean();
  const people = new Map(actors.map((a) => [String(a._id), a]));
  const itemIds = rows.map((row) => row.itemId).filter(Boolean);
  const items = itemIds.length
    ? await InventoryItem.find({ _id: { $in: itemIds } }).select("name sku").lean()
    : [];
  const itemMap = new Map(items.map((item) => [String(item._id), item]));
  const groupIds = [...new Set(rows.map((row) => String(row.saleGroupId || row._id)))];
  const invoices = groupIds.length
    ? await Invoice.find({
        clientId: clientObjectId,
        saleGroupId: { $in: rows.map((row) => row.saleGroupId).filter(Boolean) },
        status: "ISSUED",
      })
        .select("saleGroupId number")
        .lean()
    : [];
  const invoiceByGroup = new Map(invoices.map((inv) => [String(inv.saleGroupId), { id: idString(inv._id), number: inv.number }]));

  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = String(row.saleGroupId || row._id);
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }
  const saleGroups = [...grouped.entries()].map(([groupId, lines]) => {
    const first = lines[0];
    const actor = people.get(String(first.userId));
    const invoice = first.saleGroupId ? invoiceByGroup.get(String(first.saleGroupId)) ?? null : null;
    const amountPaise = lines.reduce((total, line) => total + toPaise(Number(line.amount ?? 0)), 0);
    const taxablePaise = lines.reduce((total, line) => total + toPaise(Number(line.taxableAmount ?? line.amount ?? 0)), 0);
    const gstPaise = lines.reduce((total, line) => total + toPaise(Number(line.gstAmount ?? 0)), 0);
    const discountPaise = lines.reduce((total, line) => total + toPaise(Number(line.discountAmount ?? 0)), 0);
    return {
      id: groupId,
      saleGroupId: first.saleGroupId ? String(first.saleGroupId) : groupId,
      amount: fromPaise(amountPaise),
      taxableAmount: fromPaise(taxablePaise),
      gstAmount: fromPaise(gstPaise),
      discountAmount: fromPaise(discountPaise),
      units: lines.reduce((total, line) => total + Number(line.units ?? 0), 0),
      lineCount: lines.length,
      notes: first.notes || "",
      proofUrl: first.proofUrl || "",
      actorName: actor?.name || "Someone",
      actorRole: normalizeRole(actor?.role),
      soldAt: first.soldAt ? new Date(first.soldAt).toISOString() : "",
      invoiceId: invoice?.id ?? null,
      invoiceNumber: invoice?.number ?? null,
      lines: lines.map((line) => {
        const item = line.itemId ? itemMap.get(String(line.itemId)) : null;
        const catalogPaise = Number(line.catalogUnitBasePaise ?? line.unitBasePricePaise ?? 0);
        return {
          id: idString(line._id),
          sku: line.sku || item?.sku || "",
          name: item?.name || (line.sku ? `SKU ${line.sku}` : "General sale"),
          hsn: line.hsn || "",
          units: Number(line.units ?? 0),
          catalogUnitPrice: fromPaise(catalogPaise),
          unitPrice: fromPaise(Number(line.unitBasePricePaise ?? catalogPaise)),
          discountAmount: Number(line.discountAmount ?? 0),
          gstRate: Number(line.gstRate ?? 0),
          gstTreatment: line.gstTreatment === "none" ? "none" : "included",
          taxableAmount: Number(line.taxableAmount ?? line.amount ?? 0),
          gstAmount: Number(line.gstAmount ?? 0),
          amount: Number(line.amount ?? 0),
        };
      }),
    };
  });
  const byDate = new Map<string, typeof saleGroups>();
  for (const group of saleGroups) {
    const key = group.soldAt ? istDateKey(new Date(group.soldAt)) : "unknown";
    const list = byDate.get(key) ?? [];
    list.push(group);
    byDate.set(key, list);
  }
  const days = [...byDate.entries()].map(([dateKey, dayGroups]) => {
    const lines = dayGroups.flatMap((group) => group.lines);
    const invoices = dayGroups.filter((group) => group.invoiceId);
    const actors = [...new Set(dayGroups.map((group) => group.actorName))];
    return {
      id: dateKey,
      dateKey,
      soldAt: dayGroups[0]?.soldAt ?? "",
      amount: fromPaise(dayGroups.reduce((total, group) => total + toPaise(group.amount), 0)),
      taxableAmount: fromPaise(dayGroups.reduce((total, group) => total + toPaise(group.taxableAmount), 0)),
      gstAmount: fromPaise(dayGroups.reduce((total, group) => total + toPaise(group.gstAmount), 0)),
      discountAmount: fromPaise(dayGroups.reduce((total, group) => total + toPaise(group.discountAmount), 0)),
      units: dayGroups.reduce((total, group) => total + group.units, 0),
      lineCount: lines.length,
      saleCount: dayGroups.length,
      actorName: actors.join(", "),
      invoiceId: invoices.length === 1 ? invoices[0].invoiceId : null,
      invoiceNumber: invoices.length === 1 ? invoices[0].invoiceNumber : null,
      groups: dayGroups,
      lines,
    };
  });
  const total = days.length;
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const entries = days.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE);
  return {
    restricted: clampPeriodForRole({ kind: "all" }, opts.role).kind === "month",
    period: periodKey(period),
    periodLabel: periodLabel(period),
    page,
    pageSize: HISTORY_PAGE_SIZE,
    total,
    pageCount,
    /** Sum of every sale in the period, not just the current page. */
    periodTotal: Number(sum[0]?.total ?? 0),
    entries,
  };
}

export async function listClientActivity(
  clientId: string,
  opts: { period: Period; page?: number; role: Role },
) {
  await dbConnect();
  const period = clampPeriodForRole(opts.period, opts.role);
  const page = Math.max(1, opts.page ?? 1);
  const filter = { clientId, ...periodFilter("createdAt", period) };
  const [total, rows] = await Promise.all([
    ClientActivity.countDocuments(filter),
    ClientActivity.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * HISTORY_PAGE_SIZE)
      .limit(HISTORY_PAGE_SIZE)
      .lean(),
  ]);
  const actors = await User.find({
    _id: { $in: rows.map((row) => row.actorId).filter(Boolean) },
  })
    .select("name role")
    .lean();
  const people = new Map(actors.map((a) => [String(a._id), a]));
  return {
    restricted: clampPeriodForRole({ kind: "all" }, opts.role).kind === "month",
    period: periodKey(period),
    periodLabel: periodLabel(period),
    page,
    total,
    pageCount: Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE)),
    entries: rows.map((row) => {
      const actor = people.get(String(row.actorId));
      return {
        id: idString(row._id),
        kind: row.kind,
        message: row.message,
        actorName: actor?.name || "Someone",
        actorRole: normalizeRole(actor?.role),
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : "",
      };
    }),
  };
}

export async function getPublicProgress(token: string) {
  await dbConnect();
  const client = await Client.findOne({
    trackingToken: token,
    lifecycleStatus: "active",
  })
    .select("name companyName")
    .lean();
  if (!client) return null;

  const platforms = await PlatformAccount.find({
    clientId: client._id,
    status: { $ne: "na" },
  })
    .select("platform status")
    .lean();
  const milestones = await Milestone.find({
    platformAccountId: { $in: platforms.map((p) => p._id) },
  })
    .select("platformAccountId label status sortOrder")
    .sort({ sortOrder: 1 })
    .lean();

  const publicPlatforms = platforms.map((p) => ({
    id: idString(p._id),
    platform: p.platform as Platform,
    status: p.status as PlatformStatus,
    milestones: milestones
      .filter((m) => String(m.platformAccountId) === String(p._id))
      .map((m) => ({
        id: idString(m._id),
        label: m.label,
        status: m.status,
      })),
  }));

  return {
    name: client.name || client.companyName || "Your account",
    companyName: client.companyName || "",
    progress: milestoneProgress(publicPlatforms),
    platforms: publicPlatforms,
  };
}

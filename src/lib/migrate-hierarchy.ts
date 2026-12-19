import type { Db } from "mongodb";
import { legacyNormalizeTrack } from "@/lib/tracks";

const V2_FLAG = "hierarchy-v2";
const V3_FLAG = "hierarchy-v3";
const TRACKS_FLAG = "tracks-v1";

type MetaDoc = { _id: string; status?: string; at?: Date };
type Meta = ReturnType<typeof metaCollection>;

function metaCollection(db: Db) {
  return db.collection<MetaDoc>("app_meta");
}

let pending: Promise<void> | null = null;

/**
 * Role and track migrations, each run once (guarded by a flag in `app_meta`).
 *
 * v2 (legacy, four layers): SUPER_MANAGER -> MANAGER, old MANAGER -> TEAM_LEAD.
 *   Only does anything when SUPER_MANAGER data exists, so a database that already
 *   holds only ADMIN / MANAGER / ACCOUNT_SPECIALIST is never touched. Order is
 *   load-bearing: old `MANAGER` rows must become `TEAM_LEAD` before `SUPER_MANAGER`
 *   rows become `MANAGER`. It is kept only so a database that never saw v2 can
 *   reach the v2 shape before v3 collapses it.
 *
 * v3 (current, three layers: ADMIN > MANAGER > ACCOUNT_SPECIALIST):
 *   - TEAM_MEMBER and TEAM_LEAD users become ACCOUNT_SPECIALIST.
 *   - A TEAM_MEMBER used to report to a TEAM_LEAD (`managerId` = lead). They are
 *     re-pointed at that lead's Manager. If the lead had no Manager they end up
 *     unlinked (`managerId` null) and show under "without a Manager" for Admin.
 *   - A TEAM_LEAD keeps `managerId` (already a Manager).
 *   - Role access: ACCOUNT_SPECIALIST takes the TEAM_MEMBER row (the more
 *     restrictive one), else the TEAM_LEAD row; both legacy rows are removed.
 *   - Column visibility: ACCOUNT_SPECIALIST = TEAM_MEMBER AND TEAM_LEAD flags when
 *     both exist (never widens access); the legacy keys are removed.
 *   Client ownership (`primaryAmId`, assignments, sales) is keyed by user id and
 *   does not move.
 */
export function ensureHierarchyMigration() {
  if (!pending) {
    pending = run().catch((error) => {
      pending = null;
      throw error;
    });
  }
  return pending;
}

async function run() {
  const mongoose = (await import("mongoose")).default;
  const db = mongoose.connection.db;
  if (!db) return;

  const meta = metaCollection(db);
  if (!(await runOnce(meta, V2_FLAG, () => applyV2(db)))) return;
  if (!(await runOnce(meta, V3_FLAG, () => applyV3(db)))) return;
  await runOnce(meta, TRACKS_FLAG, () => applyTracks(db));
}

/** Returns true when the migration is complete (by us or another instance). */
async function runOnce(meta: Meta, flagId: string, apply: () => Promise<void>) {
  const existing = await meta.findOne({ _id: flagId });
  if (existing?.status === "done") return true;

  const staleBefore = new Date(Date.now() - 60_000);
  if (existing?.status === "running" && existing.at instanceof Date && existing.at < staleBefore) {
    await meta.deleteOne({ _id: flagId, status: "running" });
  } else if (existing?.status === "running") {
    if (await waitForDone(meta, flagId)) return true;
  }

  try {
    await meta.insertOne({ _id: flagId, status: "running", at: new Date() });
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code !== 11000) throw error;
    return waitForDone(meta, flagId);
  }

  try {
    await apply();
    await meta.updateOne({ _id: flagId }, { $set: { status: "done", at: new Date() } });
    return true;
  } catch (error) {
    await meta.deleteOne({ _id: flagId, status: "running" });
    throw error;
  }
}

async function waitForDone(meta: Meta, flagId: string) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const current = await meta.findOne({ _id: flagId });
    if (current?.status === "done") return true;
    if (!current) return false;
  }
  return false;
}

async function pickCollection(db: Db, names: string[]) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name));
  return db.collection(names.find((name) => existing.has(name)) ?? names[0]);
}

async function applyV2(db: Db) {
  const users = await pickCollection(db, ["users"]);
  const access = await pickCollection(db, ["roleaccesses", "roleaccess"]);
  const columns = await pickCollection(db, ["clientcolumns"]);
  const groups = await pickCollection(db, ["groups"]);
  const meta = metaCollection(db);

  const userPhaseId = "hierarchy-v2-users";
  const userPhase = await meta.findOne({ _id: userPhaseId });
  if (userPhase?.status !== "done") {
    if (userPhase?.status === "leads-renamed") {
      await users.updateMany({ role: "SUPER_MANAGER" }, { $set: { role: "MANAGER" } });
    } else {
      const superManagers = await users.countDocuments({ role: "SUPER_MANAGER" });
      if (superManagers > 0) {
        await users.updateMany({ role: "MANAGER" }, { $set: { role: "TEAM_LEAD" } });
        await meta.updateOne(
          { _id: userPhaseId },
          { $set: { status: "leads-renamed", at: new Date() } },
          { upsert: true },
        );
        await users.updateMany({ role: "SUPER_MANAGER" }, { $set: { role: "MANAGER" } });
      }
    }
    await meta.updateOne(
      { _id: userPhaseId },
      { $set: { status: "done", at: new Date() } },
      { upsert: true },
    );
  }

  const smAccess = await access.findOne({ role: "SUPER_MANAGER" });
  const managerAccess = await access.findOne({ role: "MANAGER" });
  const leadAccess = await access.findOne({ role: "TEAM_LEAD" });
  if (smAccess && managerAccess && !leadAccess) {
    await access.updateOne({ _id: managerAccess._id }, { $set: { role: "TEAM_LEAD" } });
    await access.updateOne({ _id: smAccess._id }, { $set: { role: "MANAGER" } });
  } else if (smAccess && leadAccess && !managerAccess) {
    await access.updateOne({ _id: smAccess._id }, { $set: { role: "MANAGER" } });
  } else if (smAccess && !managerAccess && !leadAccess) {
    await access.updateOne({ _id: smAccess._id }, { $set: { role: "MANAGER" } });
  }

  await columns.updateMany(
    {
      "visible.SUPER_MANAGER": { $exists: true },
      "visible.TEAM_LEAD": { $exists: false },
      "visible.MANAGER": { $exists: true },
    },
    { $rename: { "visible.MANAGER": "visible.TEAM_LEAD" } },
  );
  await columns.updateMany(
    { "visible.SUPER_MANAGER": { $exists: true } },
    { $rename: { "visible.SUPER_MANAGER": "visible.MANAGER" } },
  );

  const groupDocs = await groups.find({}).toArray();
  for (const group of groupDocs) {
    if (!group.smUserId) continue;
    await users.updateMany(
      {
        role: "TEAM_LEAD",
        groupId: group._id,
        $or: [{ managerId: null }, { managerId: { $exists: false } }],
      },
      { $set: { managerId: group.smUserId } },
    );
  }
}

async function applyV3(db: Db) {
  const users = await pickCollection(db, ["users"]);
  const access = await pickCollection(db, ["roleaccesses", "roleaccess"]);
  const columns = await pickCollection(db, ["clientcolumns"]);

  // 1. Team Members move up to their lead's Manager before leads are renamed.
  const leads = await users.find({ role: "TEAM_LEAD" }).project({ _id: 1, managerId: 1 }).toArray();
  for (const lead of leads) {
    await users.updateMany(
      { role: "TEAM_MEMBER", managerId: lead._id },
      { $set: { managerId: lead.managerId ?? null } },
    );
  }

  // 2. Both lower tiers collapse into Account Specialist.
  await users.updateMany(
    { role: { $in: ["TEAM_LEAD", "TEAM_MEMBER"] } },
    { $set: { role: "ACCOUNT_SPECIALIST" } },
  );

  // 3. Role access rows (unique on `role`).
  const specialistAccess = await access.findOne({ role: "ACCOUNT_SPECIALIST" });
  const memberAccess = await access.findOne({ role: "TEAM_MEMBER" });
  const leadAccess = await access.findOne({ role: "TEAM_LEAD" });
  if (!specialistAccess) {
    const source = memberAccess ?? leadAccess;
    if (source) await access.updateOne({ _id: source._id }, { $set: { role: "ACCOUNT_SPECIALIST" } });
  }
  await access.deleteMany({ role: { $in: ["TEAM_LEAD", "TEAM_MEMBER"] } });

  // 4. Column visibility flags.
  const cols = await columns
    .find({ $or: [{ "visible.TEAM_LEAD": { $exists: true } }, { "visible.TEAM_MEMBER": { $exists: true } }] })
    .toArray();
  for (const col of cols) {
    const visible = (col.visible ?? {}) as Record<string, unknown>;
    const flags = ["TEAM_MEMBER", "TEAM_LEAD"]
      .filter((key) => key in visible)
      .map((key) => Boolean(visible[key]));
    const update: Record<string, unknown> = {
      $unset: { "visible.TEAM_LEAD": "", "visible.TEAM_MEMBER": "" },
    };
    if (!("ACCOUNT_SPECIALIST" in visible)) {
      update.$set = { "visible.ACCOUNT_SPECIALIST": flags.every(Boolean) };
    }
    await columns.updateOne({ _id: col._id }, update);
  }
}

/**
 * tracks-v1: give every client a canonical `track` derived from its stored `planType`
 * using the historical substring rules (`legacyNormalizeTrack`). `planType` is left
 * untouched. Users get an explicit `track: null` (all tracks). Only documents with
 * no `track` are touched, so re-runs and values set later by Admin are safe.
 */
async function applyTracks(db: Db) {
  const clients = await pickCollection(db, ["clients"]);
  const users = await pickCollection(db, ["users"]);

  const plans = (await clients.distinct("planType", { track: { $exists: false } })) as (string | null)[];
  for (const plan of plans) {
    const track = legacyNormalizeTrack(plan);
    const filter = plan == null ? { track: { $exists: false }, planType: null } : { track: { $exists: false }, planType: plan };
    await clients.updateMany(filter, { $set: { track } });
  }
  // Documents with no planType field at all.
  await clients.updateMany({ track: { $exists: false } }, { $set: { track: "all_platforms" } });
  await users.updateMany({ track: { $exists: false } }, { $set: { track: null } });
}

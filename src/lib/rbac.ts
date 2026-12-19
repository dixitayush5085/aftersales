import { Types } from "mongoose";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/access";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/user";
import { normalizeRole, type Role, type Track } from "@/types";
import { isTrack } from "@/lib/tracks";

export type SessionUser = {
  id: string;
  role: Role;
  name?: string | null;
  email?: string | null;
};

export async function requireUser(): Promise<SessionUser> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  return { ...session.user, role: normalizeRole(session.user.role) };
}

export async function canManageUsers(role: Role) {
  return hasPermission(role, "inviteUsers");
}

export async function canInviteUsers(role: Role) {
  return hasPermission(role, "inviteUsers");
}

export async function canPromoteUsers(role: Role) {
  return hasPermission(role, "promoteUsers");
}

export async function canSetReportsTo(role: Role) {
  return hasPermission(role, "setReportsTo");
}

export async function canAccessTeam(role: Role) {
  return hasPermission(role, "accessTeam");
}

export async function canAssignClients(role: Role) {
  return hasPermission(role, "assignClients");
}

export async function canSeeRolledBack(role: Role) {
  return hasPermission(role, "viewRolledBack");
}

export async function canManageAccess(role: Role) {
  return hasPermission(role, "manageAccess");
}

/**
 * Visibility follows a two-step reporting chain:
 *   ADMIN sees everyone.
 *   MANAGER sees themself and the Account Specialists whose `managerId` is theirs.
 *   ACCOUNT_SPECIALIST sees only themself.
 */
export async function visibleUserIds(user: SessionUser): Promise<string[] | "all"> {
  if (user.role === "ADMIN") return "all";

  if (user.role === "ACCOUNT_SPECIALIST") {
    return [user.id];
  }

  await dbConnect();
  const team = await User.find({ managerId: user.id }).select("_id role").lean();
  return [
    user.id,
    ...team
      .filter((t) => normalizeRole(String(t.role)) === "ACCOUNT_SPECIALIST")
      .map((t) => String(t._id)),
  ];
}

/** Account Specialists this user is allowed to assign. Caller must already have assignClients. */
export async function assignableSpecialistIds(user: SessionUser): Promise<string[] | "all"> {
  if (user.role === "ADMIN") return "all";
  if (user.role !== "MANAGER") return [];

  await dbConnect();
  const team = await User.find({ isActive: true, managerId: user.id }).select("_id role").lean();
  return team
    .filter((t) => normalizeRole(String(t.role)) === "ACCOUNT_SPECIALIST")
    .map((t) => String(t._id));
}

/**
 * Track this user is limited to, or null for all tracks. Admin is never limited.
 * Read from the database so a change by Admin applies without re-login.
 */
export async function trackScopeFor(user: SessionUser): Promise<Track | null> {
  if (user.role === "ADMIN") return null;
  await dbConnect();
  const row = await User.findById(user.id).select("track").lean();
  return isTrack(row?.track) ? row.track : null;
}

/**
 * Effective track filter. A user's own scope always wins; otherwise an optional
 * requested filter (e.g. `?track=amazon_fba`) applies. Returns null for "all tracks".
 */
export async function effectiveTrack(
  user: SessionUser,
  requested?: string | null,
): Promise<Track | null> {
  const scope = await trackScopeFor(user);
  if (scope) return scope;
  return isTrack(requested) ? requested : null;
}

/** Client scope for this user, plus an optional track filter (see `effectiveTrack`). */
export async function clientMatchFor(
  user: SessionUser,
  requestedTrack?: string | null,
): Promise<Record<string, unknown>> {
  const [base, track] = await Promise.all([baseClientMatch(user), effectiveTrack(user, requestedTrack)]);
  return track ? { ...base, track } : base;
}

async function baseClientMatch(user: SessionUser): Promise<Record<string, unknown>> {
  if (user.role === "ADMIN") {
    return { lifecycleStatus: "active" };
  }

  if (user.role === "ACCOUNT_SPECIALIST") {
    return {
      lifecycleStatus: "active",
      $or: [
        { primaryAmId: new Types.ObjectId(user.id) },
        { _id: { $in: await assignedClientIds(user.id) } },
      ],
    };
  }

  const ids = await visibleUserIds(user);
  const objectIds = ids === "all" ? [] : ids.map((id) => new Types.ObjectId(id));

  return {
    lifecycleStatus: "active",
    primaryAmId: { $in: objectIds },
  };
}

async function assignedClientIds(userId: string) {
  const { Assignment } = await import("@/models/ops");
  const rows = await Assignment.find({ userId }).select("clientId").lean();
  return rows.map((r) => r.clientId);
}

export async function assertCanAccessClient(user: SessionUser, clientId: string) {
  const { Client } = await import("@/models/client");
  await dbConnect();
  const match = await clientMatchFor(user);
  const client = await Client.findOne({
    _id: new Types.ObjectId(clientId),
    ...match,
  } as never).lean();
  if (!client && user.role !== "ADMIN") {
    const fallback = await Client.findById(clientId).lean();
    if (!fallback || fallback.lifecycleStatus === "rolled_back") {
      throw new Error("Not found");
    }
    throw new Error("Forbidden");
  }
  if (!client) {
    const adminClient = await Client.findById(clientId).lean();
    if (!adminClient) throw new Error("Not found");
    return adminClient;
  }
  return client;
}

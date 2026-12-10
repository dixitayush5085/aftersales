import { dbConnect } from "@/lib/db";
import { mergeRoleAccess } from "@/lib/access-policy";
import { RoleAccess } from "@/models/access";
import { normalizeRole, type Permission, type PermissionSet, type Role } from "@/types";

export { CONFIGURABLE_ROLES, isLocked } from "@/lib/access-policy";

let cache: { at: number; matrix: Record<Role, PermissionSet> } | null = null;
const CACHE_MS = 4_000;

export function clearAccessCache() {
  cache = null;
}

export async function getAccessMatrix(): Promise<Record<Role, PermissionSet>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.matrix;
  await dbConnect();
  const rows = await RoleAccess.find().lean();
  const byRole = new Map(rows.map((row) => [String(row.role), row.permissions as Partial<PermissionSet>]));
  // Legacy rows are rewritten by migrate-hierarchy.ts; the fallbacks below keep
  // permissions sensible if a row has not been migrated yet.
  const pick = (role: Role) => {
    const stored = byRole.get(role);
    if (stored) return stored;
    if (role === "MANAGER") return byRole.get("SUPER_MANAGER");
    if (role === "ACCOUNT_SPECIALIST") return byRole.get("TEAM_MEMBER") ?? byRole.get("TEAM_LEAD");
    return undefined;
  };
  const matrix = {
    ADMIN: mergeRoleAccess("ADMIN", pick("ADMIN")),
    MANAGER: mergeRoleAccess("MANAGER", pick("MANAGER")),
    ACCOUNT_SPECIALIST: mergeRoleAccess("ACCOUNT_SPECIALIST", pick("ACCOUNT_SPECIALIST")),
  };
  cache = { at: Date.now(), matrix };
  return matrix;
}

export async function permissionsFor(role: Role): Promise<PermissionSet> {
  const matrix = await getAccessMatrix();
  return matrix[normalizeRole(role)];
}

export async function hasPermission(role: Role, permission: Permission) {
  const set = await permissionsFor(role);
  return Boolean(set[permission]);
}

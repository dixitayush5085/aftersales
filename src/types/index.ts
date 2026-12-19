export const ROLES = ["ADMIN", "MANAGER", "ACCOUNT_SPECIALIST"] as const;

export type Role = (typeof ROLES)[number];

/** Lowest privilege first. Used to block inviting or promoting to an equal or higher role. */
const ROLE_RANK: Record<Role, number> = {
  ACCOUNT_SPECIALIST: 1,
  MANAGER: 2,
  ADMIN: 3,
};

export const PLATFORMS = ["amazon", "flipkart", "meesho"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<Platform, string> = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  meesho: "Meesho",
};

export const PLATFORM_STATUSES = ["open", "pending", "done", "na"] as const;
export type PlatformStatus = (typeof PLATFORM_STATUSES)[number];

export const MILESTONE_STATUSES = ["pending", "in_progress", "done", "blocked"] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const LIFECYCLE_STATUSES = ["active", "rolled_back"] as const;
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];

export const GST_STATUSES = ["YES", "NO", "APPLIED", "APPLIED_THROUGH_US"] as const;
export type GstStatus = (typeof GST_STATUSES)[number];

export const GST_LABELS: Record<GstStatus, string> = {
  YES: "GST yes",
  NO: "No GST",
  APPLIED: "Applied",
  APPLIED_THROUGH_US: "Applied via us",
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  ACCOUNT_SPECIALIST: "Account Specialist",
};

export const PERMISSIONS = [
  "assignClients",
  "accessTeam",
  "inviteUsers",
  "promoteUsers",
  "setReportsTo",
  "viewRolledBack",
  "manageAccess",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type PermissionSet = Record<Permission, boolean>;

export const PERMISSION_META: Record<
  Permission,
  { label: string; description: string }
> = {
  assignClients: {
    label: "Assign clients",
    description: "See Unassigned and give converted clients to an Account Specialist.",
  },
  accessTeam: {
    label: "View team",
    description: "Open the Team page and copy invite / password links.",
  },
  inviteUsers: {
    label: "Invite people",
    description: "Send invites for roles below yours. Managers can invite Account Specialists; only Admin can invite Managers.",
  },
  promoteUsers: {
    label: "Promote",
    description: "Promote Account Specialist → Manager. Only Admin can create a Manager.",
  },
  setReportsTo: {
    label: "Link reporting",
    description: "Attach an Account Specialist to a Manager.",
  },
  viewRolledBack: {
    label: "See rolled back",
    description: "See clients that LMS rolled back from converted.",
  },
  manageAccess: {
    label: "Configure access",
    description: "Turn actions on or off for each role. Admin only.",
  },
};

export function nextRole(role: Role): Role | null {
  if (role === "ACCOUNT_SPECIALIST") return "MANAGER";
  return null;
}

/** Admin may grant any role. Everyone else may grant only roles strictly below their own. */
export function canGrantRole(actor: Role, target: Role) {
  if (actor === "ADMIN") return true;
  return ROLE_RANK[target] < ROLE_RANK[actor];
}

/**
 * Map a stored or session role onto the current three-role catalog.
 * Legacy values (kept only so old DB rows and old JWTs keep working until the
 * migration in `migrate-hierarchy.ts` has rewritten them):
 *   SUPER_MANAGER -> MANAGER
 *   TEAM_LEAD     -> ACCOUNT_SPECIALIST
 *   TEAM_MEMBER   -> ACCOUNT_SPECIALIST
 * A stored `MANAGER` stays `MANAGER`. Unknown values fall back to the lowest
 * privilege (ACCOUNT_SPECIALIST).
 */
export function normalizeRole(role: string | null | undefined): Role {
  if (role === "ADMIN" || role === "MANAGER" || role === "ACCOUNT_SPECIALIST") {
    return role;
  }
  if (role === "SUPER_MANAGER") return "MANAGER";
  if (role === "TEAM_LEAD" || role === "TEAM_MEMBER") return "ACCOUNT_SPECIALIST";
  return "ACCOUNT_SPECIALIST";
}

export const PLATFORM_STATUS_LABELS: Record<PlatformStatus, string> = {
  open: "Not started",
  pending: "In progress",
  done: "Complete",
  na: "Not needed",
};

export const MILESTONE_STATUS_LABELS: Record<MilestoneStatus, string> = {
  pending: "Pending",
  in_progress: "In progress",
  done: "Completed",
  blocked: "Blocked",
};

export const PUBLIC_MILESTONE_LABELS: Record<MilestoneStatus, string> = {
  pending: "Pending",
  in_progress: "In progress",
  done: "Completed",
  blocked: "Blocked",
};

export const ACTIVITY_KINDS = [
  "note",
  "status",
  "credential",
  "stock",
  "sale",
  "health",
  "ads",
  "profile",
  "payment",
  "invoice",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** Canonical service tracks. Stored on `Client.track` and (optionally) `User.track`. */
export const TRACKS = ["all_platforms", "amazon_fba"] as const;
export type Track = (typeof TRACKS)[number];

export const TRACK_LABELS: Record<Track, string> = {
  all_platforms: "All Platforms",
  amazon_fba: "Amazon FBA",
};

/** Options for plan/track pickers. `value` is the canonical track. */
export const PLAN_OPTIONS = TRACKS.map((value) => ({ value, label: TRACK_LABELS[value] }));

export const COLUMN_VALUE_TYPES = [
  "identity",
  "contact",
  "badge",
  "money",
  "platforms",
  "owner",
  "text",
  "date",
] as const;
export type ColumnValueType = (typeof COLUMN_VALUE_TYPES)[number];

export const CUSTOM_COLUMN_TYPES = ["text", "money", "date"] as const;
export type CustomColumnType = (typeof CUSTOM_COLUMN_TYPES)[number];

export type ColumnKind = "builtin" | "custom";
export type ColumnVisibility = Record<Role, boolean>;

export type ClientColumn = {
  key: string;
  label: string;
  kind: ColumnKind;
  type: ColumnValueType;
  sortOrder: number;
  visible: ColumnVisibility;
};

export const CUSTOM_COLUMN_TYPE_LABELS: Record<CustomColumnType, string> = {
  text: "Text",
  money: "Amount",
  date: "Date",
};

export const PAYMENT_MODES = ["upi", "bank_transfer", "card", "cash", "cheque", "other"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  upi: "UPI",
  bank_transfer: "Bank transfer",
  card: "Card",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
};

/**
 * `none`: no GST on this payment (taxable = amount).
 * `included`: the amount received already contains GST at `gstRate`.
 */
export const GST_TREATMENTS = ["none", "included"] as const;
export type GstTreatment = (typeof GST_TREATMENTS)[number];

export const GST_RATE_OPTIONS = [0, 5, 12, 18, 28] as const;

export const PAYMENT_STATUSES = ["unpaid", "partial", "paid", "overpaid"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  unpaid: "No payment yet",
  partial: "Partly paid",
  paid: "Paid in full",
  overpaid: "Overpaid",
};

export const SKU_PREFIX = "SKU";
export const SKU_START = 1001;

/** "No movement for at least N days" filters on the admin stock view. */
export const AGING_OPTIONS = [
  { value: "30", label: "30+ days idle" },
  { value: "60", label: "60+ days idle" },
  { value: "90", label: "90+ days idle" },
  { value: "180", label: "6+ months idle" },
  { value: "365", label: "1+ year idle" },
] as const;

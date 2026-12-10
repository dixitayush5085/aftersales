import type { Role, Track } from "@/types";

export type StaffPerson = {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  /** Track this person is limited to, or "" for all tracks. */
  track: Track | "";
  managerId: string;
  groupId: string;
  inviteToken: string;
};

export type TreeNode = StaffPerson & {
  reports: TreeNode[];
  parentId?: string;
};

export type OrgChart = {
  admins: StaffPerson[];
  /** One branch per Manager, with their Account Specialists as reports. */
  branches: TreeNode[];
  /** Account Specialists with no (or an unknown) Manager. */
  unlinkedSpecialists: StaffPerson[];
};

function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name);
}

export function buildOrg(staff: StaffPerson[]): OrgChart {
  const admins = staff.filter((s) => s.role === "ADMIN").sort(byName);
  const managers = staff.filter((s) => s.role === "MANAGER").sort(byName);
  const specialists = staff.filter((s) => s.role === "ACCOUNT_SPECIALIST").sort(byName);

  const linked = new Set<string>();
  const branches = managers.map((manager) => {
    const reports = specialists
      .filter((person) => person.managerId === manager.id)
      .map((person) => {
        linked.add(person.id);
        return { ...person, reports: [], parentId: manager.id };
      });
    return { ...manager, reports };
  });

  const unlinkedSpecialists = specialists.filter((person) => !linked.has(person.id));
  return { admins, branches, unlinkedSpecialists };
}

export function countReports(node: TreeNode): number {
  return node.reports.reduce((sum, child) => sum + 1 + countReports(child), 0);
}

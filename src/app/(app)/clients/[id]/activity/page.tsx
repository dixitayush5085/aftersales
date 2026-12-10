import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { listClientActivity } from "@/lib/queries/clients";
import { resolvePeriodForRole, periodKey } from "@/lib/ist-date";
import { ClientActivity } from "@/components/client-activity";
import { isPeriodRestricted } from "@/lib/ist-date";
import { PeriodFilter } from "@/components/period-filter";
import { Pagination } from "@/components/pagination";

export default async function ClientActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ period?: string; page?: string }>;
}) {
  const session = await auth();
  if (!session?.user) return null;
  const { id } = await params;
  const query = await searchParams;
  try {
    await assertCanAccessClient(session.user, id);
  } catch {
    notFound();
  }
  // ACCOUNT_SPECIALIST is clamped to the current IST month whatever ?period= says.
  const role = session.user.role;
  const period = resolvePeriodForRole(query.period, role);
  const page = Number(query.page || 1);
  const activity = await listClientActivity(id, { period, page, role });
  const base = `/clients/${id}/activity`;
  return (
    <div className="space-y-4">
      <PeriodFilter basePath={base} period={period} locked={isPeriodRestricted(role)} />
      <ClientActivity clientId={id} activity={activity.entries} restricted={activity.restricted} periodLabel={activity.periodLabel} />
      <Pagination
        page={activity.page}
        pageCount={activity.pageCount}
        hrefFor={(p) => `${base}?period=${periodKey(period)}&page=${p}`}
      />
    </div>
  );
}

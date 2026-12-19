import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { canSeeColumn } from "@/lib/columns";
import { assertCanAccessClient } from "@/lib/rbac";
import { listClientPayments } from "@/lib/queries/payments";
import { periodKey, resolvePeriodForRole } from "@/lib/ist-date";
import { ClientPayments } from "@/components/client-payments";
import { isPeriodRestricted } from "@/lib/ist-date";
import { PeriodFilter } from "@/components/period-filter";
import { Pagination } from "@/components/pagination";
import { listClientInvoices } from "@/lib/queries/invoices";
import { getInvoiceContext } from "@/lib/invoice-context";

export default async function ClientPaymentsPage({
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
    // Role scope + track scope.
    await assertCanAccessClient(session.user, id);
  } catch {
    notFound();
  }
  // Payment amounts follow the "Plan amount" column switch.
  if (!(await canSeeColumn(session.user.role, "planAmount"))) notFound();

  // ACCOUNT_SPECIALIST is clamped to the current IST month whatever ?period= says.
  const role = session.user.role;
  const period = resolvePeriodForRole(query.period, role);
  const data = await listClientPayments(id, { period, page: Number(query.page || 1), role });
  const base = `/clients/${id}/payments`;

  const [invoices, invoiceCtx] = await Promise.all([listClientInvoices(id, role), getInvoiceContext(id, role)]);
  return (
    <div className="space-y-4">
      <PeriodFilter basePath={base} period={period} locked={isPeriodRestricted(role)} />
      <ClientPayments clientId={id} data={data} canVoid={session.user.role !== "ACCOUNT_SPECIALIST"} invoices={invoices} invoiceCtx={invoiceCtx} />
      <Pagination
        page={data.page}
        pageCount={data.pageCount}
        hrefFor={(p) => `${base}?period=${periodKey(period)}&page=${p}`}
      />
    </div>
  );
}

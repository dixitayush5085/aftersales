import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { listClientSales } from "@/lib/queries/clients";
import { listSellableItems } from "@/lib/queries/inventory";
import { resolvePeriodForRole, periodKey } from "@/lib/ist-date";
import { ClientSales } from "@/components/client-sales";
import { isPeriodRestricted } from "@/lib/ist-date";
import { PeriodFilter } from "@/components/period-filter";
import { Pagination } from "@/components/pagination";
import { getInvoiceContext } from "@/lib/invoice-context";

export default async function ClientSalesPage({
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
  const [sales, items, invoiceCtx] = await Promise.all([
    listClientSales(id, { period, page, role }),
    listSellableItems(id),
    getInvoiceContext(id, role),
  ]);
  const base = `/clients/${id}/sales`;
  return (
    <div className="space-y-4">
      <PeriodFilter basePath={base} period={period} locked={isPeriodRestricted(role)} />
      <ClientSales clientId={id} sales={sales} items={items} invoiceCtx={invoiceCtx} role={role} />
      <Pagination
        page={sales.page}
        pageCount={sales.pageCount}
        hrefFor={(p) => `${base}?period=${periodKey(period)}&page=${p}`}
      />
    </div>
  );
}

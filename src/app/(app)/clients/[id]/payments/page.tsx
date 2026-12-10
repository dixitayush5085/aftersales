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
import { getBillingSettings } from "@/lib/billing";
import { stateCodeFromName, stateName } from "@/lib/gst-states";
import { listClientInvoices } from "@/lib/queries/invoices";
import { Client } from "@/models/client";
import { dbConnect } from "@/lib/db";
import { PLATFORM_LABELS, type Platform } from "@/types";
import type { InvoiceContext } from "@/components/invoice-dialog";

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

  await dbConnect();
  const [invoices, billing, clientDoc] = await Promise.all([
    listClientInvoices(id, role),
    getBillingSettings(),
    Client.findById(id).select("name companyName address gstin state gstRate salesAmount productPlan platforms").lean(),
  ]);
  const plan = clientDoc?.productPlan ? clientDoc.productPlan[0] + clientDoc.productPlan.slice(1).toLowerCase() : "";
  const sold = (clientDoc?.platforms ?? []).map((p) => PLATFORM_LABELS[p as Platform]).filter(Boolean);
  const invoiceCtx: InvoiceContext = {
    canIssue: role === "ADMIN" || role === "MANAGER",
    isAdmin: role === "ADMIN",
    configError: billing.configError,
    supplierStateCode: billing.settings.stateCode,
    supplierStateName: stateName(billing.settings.stateCode),
    defaultSac: billing.settings.defaultSacCode,
    client: {
      name: clientDoc?.name || "",
      companyName: clientDoc?.companyName || "",
      address: clientDoc?.address || "",
      gstin: clientDoc?.gstin || "",
      stateCode: stateCodeFromName(clientDoc?.state) || "",
      salesAmount: Number(clientDoc?.salesAmount ?? 0),
      gstRate: typeof clientDoc?.gstRate === "number" ? clientDoc.gstRate : null,
      serviceLabel: `After-sales account management services${plan ? ` - ${plan} plan` : ""}${sold.length ? ` (${sold.join(", ")})` : ""}`,
    },
  };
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

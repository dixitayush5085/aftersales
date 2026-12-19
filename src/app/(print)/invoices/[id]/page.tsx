import { notFound } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import { canSeeColumn } from "@/lib/columns";
import { assertCanAccessClient } from "@/lib/rbac";
import { getInvoiceById, getInvoiceClientId } from "@/lib/queries/invoices";
import { InvoiceActions } from "@/components/invoice-actions";
import { InvoiceDocument } from "@/components/invoice-document";
import { InvoicePrintTrigger } from "@/components/invoice-print-trigger";
import { normalizeRole } from "@/types";

export const metadata = { title: "Tax Invoice" };

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  await connection();
  const session = await auth();
  if (!session?.user?.id) return null;
  const { id } = await params;
  const query = await searchParams;
  const role = normalizeRole(session.user.role);
  const user = { ...session.user, role };

  const clientId = await getInvoiceClientId(id);
  if (!clientId) notFound();
  try {
    // Same scope as the client's own pages: team + track + assignment.
    await assertCanAccessClient(user, clientId);
  } catch {
    notFound();
  }
  if (!(await canSeeColumn(role, "planAmount"))) notFound();
  // Account Specialists only see invoices dated in the current IST month.
  const invoice = await getInvoiceById(id, role);
  if (!invoice) notFound();

  return (
    <>
      <InvoicePrintTrigger enabled={query.print === "1"} />
      <InvoiceActions
        id={invoice.id}
        status={invoice.status}
        canVoid={role === "ADMIN" || role === "MANAGER"}
        backHref={`/clients/${clientId}/payments`}
      />
      <InvoiceDocument invoice={invoice} />
    </>
  );
}

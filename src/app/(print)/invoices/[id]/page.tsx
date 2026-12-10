import { notFound } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import { canSeeColumn } from "@/lib/columns";
import { assertCanAccessClient } from "@/lib/rbac";
import { getInvoiceById, getInvoiceClientId } from "@/lib/queries/invoices";
import { InvoiceActions } from "@/components/invoice-actions";
import { InvoiceDocument } from "@/components/invoice-document";
import { normalizeRole } from "@/types";

export const metadata = { title: "Tax Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user?.id) return null;
  const { id } = await params;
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

import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { getClientShell } from "@/lib/queries/clients";
import { ClientHeader } from "@/components/client-header";
import { ClientTabs } from "@/components/client-tabs";
import { canSeeColumn } from "@/lib/columns";
import { getPaymentSummary } from "@/lib/queries/payments";

export default async function ClientLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) return null;
  const { id } = await params;
  try {
    await assertCanAccessClient(session.user, id);
  } catch {
    notFound();
  }
  const showPayments = await canSeeColumn(session.user.role, "planAmount");
  const [shell, payment] = await Promise.all([
    getClientShell(id),
    showPayments ? getPaymentSummary(id) : Promise.resolve(null),
  ]);
  if (!shell) notFound();

  const origin = process.env.APP_URL || process.env.AUTH_URL || "";
  const trackingUrl = `${origin}/t/${shell.trackingToken}`;

  return (
    <div className="space-y-6">
      <ClientHeader shell={shell} trackingUrl={trackingUrl} payment={payment} />
      <ClientTabs clientId={id} showPayments={showPayments} />
      {children}
    </div>
  );
}

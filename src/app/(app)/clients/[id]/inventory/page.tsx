import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { clientCompanySales, getAdminStock, listClientInventory } from "@/lib/queries/inventory";
import { trackOf } from "@/lib/tracks";
import { ClientInventory } from "@/components/client-inventory";

export default async function ClientInventoryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return null;
  const { id } = await params;
  let client;
  try {
    client = await assertCanAccessClient(session.user, id);
  } catch {
    notFound();
  }
  const isAdmin = session.user.role === "ADMIN";
  const canSell = session.user.role === "ADMIN" || session.user.role === "MANAGER";
  const [data, companySales, admin] = await Promise.all([
    listClientInventory(id, { includeArchived: isAdmin }),
    clientCompanySales(id),
    canSell ? getAdminStock(session.user) : Promise.resolve(null),
  ]);
  return (
    <ClientInventory
      clientId={id}
      data={data}
      isAdmin={isAdmin}
      defaultTrack={trackOf(client as { track?: string | null; planType?: string | null })}
      companySales={companySales}
      canSellCompanyStock={canSell}
      companyItems={admin?.items ?? []}
    />
  );
}

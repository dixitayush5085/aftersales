import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { clientCompanySales, listClientInventory } from "@/lib/queries/inventory";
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
  const showValuation = isAdmin;
  const [data, companySales] = await Promise.all([
    listClientInventory(id, { includeArchived: isAdmin }),
    clientCompanySales(id),
  ]);
  return (
    <ClientInventory
      clientId={id}
      data={data}
      isAdmin={isAdmin}
      showValuation={showValuation}
      defaultTrack={trackOf(client as { track?: string | null; planType?: string | null })}
      companySales={companySales}
    />
  );
}

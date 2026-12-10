import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertCanAccessClient } from "@/lib/rbac";
import { listClientInventory } from "@/lib/queries/inventory";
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
  const data = await listClientInventory(id, { includeArchived: isAdmin });
  return (
    <ClientInventory
      clientId={id}
      data={data}
      isAdmin={isAdmin}
      defaultTrack={trackOf(client as { track?: string | null; planType?: string | null })}
    />
  );
}

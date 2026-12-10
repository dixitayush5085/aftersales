import { redirect } from "next/navigation";
import { Inbox } from "lucide-react";
import { auth } from "@/lib/auth";
import { columnsForRole } from "@/lib/columns";
import { canAssignClients, effectiveTrack, trackScopeFor } from "@/lib/rbac";
import { TrackFilter } from "@/components/track-filter";
import { listAssignableAms } from "@/lib/actions/clients";
import { listClients } from "@/lib/queries/clients";
import { ClientsTable } from "@/components/clients-table";
import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/pagination";

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; track?: string }>;
}) {
  const session = await auth();
  if (!session?.user) return null;
  if (!(await canAssignClients(session.user.role))) redirect("/");

  const params = await searchParams;
  const page = Number(params.page || 1);
  const [track, scope] = await Promise.all([
    effectiveTrack(session.user, params.track),
    trackScopeFor(session.user),
  ]);
  const [{ items, pageCount, total }, ams, columns] = await Promise.all([
    listClients({ user: session.user, page, unassignedOnly: true, track }),
    listAssignableAms(),
    columnsForRole(session.user.role),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
       <div>
        <h1 className="text-2xl font-semibold tracking-tight">Unassigned pool</h1>
        <p className="text-sm text-muted-foreground">
          {total} converted {total === 1 ? "client" : "clients"} waiting for an Account Specialist.
        </p>
       </div>
        <TrackFilter basePath="/inbox" active={track} locked={Boolean(scope)} />
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="Inbox is clear"
          description="New conversions from LMS will show up here automatically."
        />
      ) : (
        <>
          <ClientsTable rows={items} ams={ams} columns={columns} />
          <Pagination page={page} pageCount={pageCount} hrefFor={(p) => `/inbox?page=${p}${track ? `&track=${track}` : ""}`} />
        </>
      )}
    </div>
  );
}

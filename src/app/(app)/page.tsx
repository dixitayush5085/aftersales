import Link from "next/link";
import { ArrowRight, Inbox, RotateCcw, Users } from "lucide-react";
import { auth } from "@/lib/auth";
import { getDashboard } from "@/lib/queries/clients";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TargetProgress } from "@/components/target-progress";
import { RelativeTime } from "@/components/relative-time";
import { formatInr } from "@/lib/format";
import { PLATFORM_LABELS, ROLE_LABELS, TRACK_LABELS } from "@/types";
import { TrackBadge } from "@/components/track-badge";
import { TrackFilter } from "@/components/track-filter";
import { canAssignClients, canSeeRolledBack, trackScopeFor } from "@/lib/rbac";
import { PaymentStatusBadge } from "@/components/payment-status-badge";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string }>;
}) {
  const session = await auth();
  if (!session?.user) return null;
  const params = await searchParams;
  const [data, scope] = await Promise.all([
    getDashboard(session.user, { track: params.track }),
    trackScopeFor(session.user),
  ]);
  const trackQuery = data.track ? `?track=${data.track}` : "";
  const canInbox = await canAssignClients(session.user.role);
  const canRolled = await canSeeRolledBack(session.user.role);

  const cards: {
    href: string;
    title: string;
    value: number;
    icon: typeof Users;
    hint: string;
    tone: "cobalt" | "vermillion" | "chrome";
  }[] = [
    {
      href: `/clients${trackQuery}`,
      title: "Active clients",
      value: data.counts.active,
      icon: Users,
      hint: "In your current view",
      tone: "cobalt",
    },
    ...(canInbox
      ? [
          {
            href: `/inbox${trackQuery}`,
            title: "Unassigned",
            value: data.counts.unassigned,
            icon: Inbox,
            hint: "Waiting for an Account Specialist",
            tone: "vermillion" as const,
          },
        ]
      : []),
  ];

  if (canRolled) {
    cards.push({
      href: `/clients${trackQuery}`,
      title: "Rolled back",
      value: data.counts.rolledBack,
      icon: RotateCcw,
      hint: "Hidden from working pools",
      tone: "chrome" as const,
    });
  }

  const toneBar = {
    cobalt: "bg-poster-cobalt",
    vermillion: "bg-poster-vermillion",
    chrome: "bg-poster-chrome",
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm text-muted-foreground">Welcome back, {session.user.name}</p>
        <h1 className="text-2xl font-semibold tracking-tight">
          {ROLE_LABELS[session.user.role]} dashboard
        </h1>
      </div>
      <TrackFilter
        basePath="/"
        active={data.track}
        locked={Boolean(scope)}
        counts={data.byTrack}
      />
      {data.payments ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payments · {data.target.monthLabel}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">Collected this month</p>
              <p className="text-2xl font-semibold tabular-nums">{formatInr(data.payments.collected)}</p>
              {data.payments.gstCollected > 0 ? (
                <p className="text-xs text-muted-foreground">incl. GST {formatInr(data.payments.gstCollected)}</p>
              ) : null}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Pending balance</p>
              <p className="text-2xl font-semibold tabular-nums">{formatInr(data.payments.pending)}</p>
              <p className="text-xs text-muted-foreground">
                {data.payments.pendingClients} {data.payments.pendingClients === 1 ? "client" : "clients"}
                {data.payments.partialClients > 0 ? ` · ${data.payments.partialClients} partly paid` : ""}
              </p>
            </div>
            <p className="self-end text-xs text-muted-foreground">
              Months follow IST. Pending is contract total minus recorded payments across clients in this view.
            </p>
          </CardContent>
          {data.payments.pendingRows.length ? (
            <CardContent className="space-y-2 border-t pt-4">
              <p className="text-xs font-medium text-muted-foreground">Clients with a pending or partial balance</p>
              {data.payments.pendingRows.map((row) => (
                <Link
                  key={row.id}
                  href={`/clients/${row.id}/payments`}
                  className="flex items-center justify-between rounded-xl border bg-background/70 px-3 py-2 text-sm hover:border-primary/30"
                >
                  <span className="font-medium">{row.name}</span>
                  <PaymentStatusBadge status={row.status} pending={row.pending} />
                </Link>
              ))}
            </CardContent>
          ) : null}
        </Card>
      ) : null}
      <TargetProgress
        amount={data.target.amount}
        personal={data.target.personal}
        achieved={data.target.achieved}
        monthLabel={data.target.monthLabel}
        scopeLabel={`${data.target.scopeLabel} · ${data.track ? TRACK_LABELS[data.track] : "All tracks"}`}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link key={card.title} href={card.href}>
              <Card className="overflow-hidden transition-colors hover:border-primary/30">
                <div className={`h-1.5 ${toneBar[card.tone]}`} />
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{card.title}</CardTitle>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-3xl font-semibold tabular-nums">{card.value}</div>
                  <p className="text-xs text-muted-foreground">{card.hint}</p>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {canInbox ? (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Needs assignment</CardTitle>
              <Link href={`/inbox${trackQuery}`} className="flex items-center gap-1 text-xs font-medium text-primary">
                Open inbox <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.unassigned.length === 0 ? (
                <p className="text-sm text-muted-foreground">Inbox is clear.</p>
              ) : (
                data.unassigned.map((row) => (
                  <Link
                    key={row.id}
                    href={`/clients/${row.id}`}
                    className="flex items-center justify-between rounded-xl border bg-background/70 px-3 py-2.5 transition-colors hover:border-primary/30"
                  >
                    <div>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {row.title}
                        <TrackBadge track={row.track} className="px-2 py-0 text-[10px]" />
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {row.mobile}
                        {row.createdAt ? (
                          <>
                            {" · "}
                            <RelativeTime iso={row.createdAt} />
                          </>
                        ) : null}
                      </p>
                    </div>
                    {row.salesAmount != null ? (
                      <p className="text-sm font-medium tabular-nums">{formatInr(row.salesAmount)}</p>
                    ) : null}
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Blocked steps</CardTitle>
            <p className="text-xs text-muted-foreground">{data.counts.openSteps} open in your view</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.blocked.length === 0 ? (
              <p className="text-sm text-muted-foreground">No blocked marketplace steps.</p>
            ) : (
              data.blocked.map((row) => (
                <Link
                  key={row.id}
                  href={`/clients/${row.clientId}`}
                  className="flex items-center justify-between rounded-xl border bg-background/70 px-3 py-2.5 transition-colors hover:border-primary/30"
                >
                  <div>
                    <p className="text-sm font-medium">{row.clientTitle}</p>
                    <p className="text-xs text-muted-foreground">
                      {PLATFORM_LABELS[row.platform]} · {row.label}
                    </p>
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card className={canInbox ? "lg:col-span-2" : ""}>
          <CardHeader>
            <CardTitle className="text-base">Recent clients</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">No clients in your view yet.</p>
            ) : (
              data.recent.map((row) => (
                <Link
                  key={row.id}
                  href={`/clients/${row.id}`}
                  className="flex items-center justify-between rounded-xl border bg-background/70 px-3 py-2.5 transition-colors hover:border-primary/30"
                >
                  <div>
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {row.title}
                        <TrackBadge track={row.track} className="px-2 py-0 text-[10px]" />
                      </p>
                    <p className="text-xs text-muted-foreground">{row.mobile}</p>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <RelativeTime iso={row.createdAt} />
                  </p>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

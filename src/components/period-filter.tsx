import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentIstMonthKey, parseMonthKey, shiftMonthKey, type Period } from "@/lib/ist-date";

/** Previous / next IST month stepper plus an "All time" switch. Server component. */
export function PeriodFilter({
  basePath,
  period,
  locked = false,
  query = "",
}: {
  basePath: string;
  period: Period;
  /** Account Specialists: current IST month only, no stepping and no "All time". */
  locked?: boolean;
  /** Extra query string kept on every link, e.g. "&status=VOID". */
  query?: string;
}) {
  if (locked) return <CurrentMonthNotice label={period.kind === "month" ? period.range.label : ""} />;

  const current = currentIstMonthKey();
  const link = (value: string) => `${basePath}?period=${value}${query}`;

  if (period.kind === "all") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">All time</span>
        <Button asChild variant="outline" size="sm">
          <Link href={link(current)}>Back to this month</Link>
        </Button>
      </div>
    );
  }

  const key = period.range.key;
  const next = shiftMonthKey(key, 1);
  const canNext = (parseMonthKey(next)?.start.getTime() ?? 0) <= (parseMonthKey(current)?.start.getTime() ?? 0);

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button asChild variant="outline" size="sm">
        <Link href={link(shiftMonthKey(key, -1))} aria-label="Previous month">
          <ChevronLeft className="h-4 w-4" />
        </Link>
      </Button>
      <span className="min-w-32 text-center font-medium">{period.range.label}</span>
      {canNext ? (
        <Button asChild variant="outline" size="sm">
          <Link href={link(next)} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled aria-label="Next month">
          <ChevronRight className="h-4 w-4" />
        </Button>
      )}
      {key !== current ? (
        <Button asChild variant="ghost" size="sm">
          <Link href={link(current)}>This month</Link>
        </Button>
      ) : null}
      <Button asChild variant="ghost" size="sm">
        <Link href={link("all")}>All time</Link>
      </Button>
    </div>
  );
}

/** Shown in place of the stepper when history is not available to the signed-in role. */
export function CurrentMonthNotice({ label }: { label?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Current month (IST)</span>
      {label ? <span className="text-muted-foreground">{label}</span> : null}
      <span className="text-xs text-muted-foreground">Earlier months are available to Managers and Admin.</span>
    </div>
  );
}

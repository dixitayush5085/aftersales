import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { PLATFORM_LABELS, type Platform } from "@/types";

const PLAN_TONE: Record<string, string> = {
  BASIC: "border-border bg-muted text-muted-foreground",
  STANDARD: "border-info/25 bg-info-soft text-info",
  PREMIUM: "border-success/20 bg-success-soft text-success",
  ENTERPRISE: "border-warning/25 bg-warning-soft text-warning",
};
const PLAN_LABEL: Record<string, string> = { BASIC: "Basic", STANDARD: "Standard", PREMIUM: "Premium", ENTERPRISE: "Enterprise" };

/** LMS product plan. Renders nothing for legacy clients where it was never set. */
export function PlanBadge({ plan, className }: { plan?: string | null; className?: string }) {
  const key = (plan || "").toUpperCase();
  if (!PLAN_LABEL[key]) return null;
  return <Badge className={cn("whitespace-nowrap", PLAN_TONE[key], className)}>{PLAN_LABEL[key]}</Badge>;
}

/** Marketplaces sold per the LMS. Renders nothing when unset (legacy clients). */
export function SoldPlatformBadges({ platforms, className }: { platforms?: readonly string[] | null; className?: string }) {
  const list = (platforms ?? []).filter((p): p is Platform => p in PLATFORM_LABELS);
  if (list.length === 0) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {list.map((p) => (
        <Badge key={p} variant="outline" className="whitespace-nowrap px-2 py-0 text-[10px]">
          {PLATFORM_LABELS[p]}
        </Badge>
      ))}
    </span>
  );
}

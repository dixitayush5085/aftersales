import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { TRACK_LABELS, type Track } from "@/types";

const TONE: Record<Track, string> = {
  all_platforms: "border-info/25 bg-info-soft text-info",
  amazon_fba: "border-warning/25 bg-warning-soft text-warning",
};

/** Consistent track pill used in lists, headers and the dashboard. */
export function TrackBadge({ track, className }: { track: Track; className?: string }) {
  return <Badge className={cn("whitespace-nowrap", TONE[track], className)}>{TRACK_LABELS[track]}</Badge>;
}

import Link from "next/link";
import { TrackBadge } from "@/components/track-badge";
import { cn } from "@/lib/utils";
import { TRACKS, TRACK_LABELS, type Track } from "@/types";

/**
 * Track tabs for list pages. Users limited to one track see a fixed badge instead,
 * because the server ignores any other filter for them.
 */
export function TrackFilter({
  basePath,
  active,
  locked,
  params = {},
  counts,
}: {
  basePath: string;
  active: Track | null;
  /** True when the user is scoped to one track and cannot switch. */
  locked: boolean;
  /** Other query params to keep (page is always reset). */
  params?: Record<string, string | undefined>;
  counts?: Partial<Record<Track, number>>;
}) {
  if (locked && active) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        Track <TrackBadge track={active} />
      </div>
    );
  }

  const href = (track: Track | null) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    if (track) query.set("track", track);
    const qs = query.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const items: { track: Track | null; label: string }[] = [
    { track: null, label: "All tracks" },
    ...TRACKS.map((track) => ({ track, label: TRACK_LABELS[track] })),
  ];

  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl border bg-card p-1 text-sm">
      {items.map((item) => (
        <Link
          key={item.track ?? "all"}
          href={href(item.track)}
          className={cn(
            "rounded-lg px-3 py-1.5 font-medium transition-colors",
            item.track === active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
          )}
        >
          {item.label}
          {item.track && counts?.[item.track] != null ? (
            <span className="ml-1.5 tabular-nums opacity-70">{counts[item.track]}</span>
          ) : null}
        </Link>
      ))}
    </div>
  );
}

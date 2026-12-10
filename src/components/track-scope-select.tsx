"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setUserTrack } from "@/lib/actions/users";
import { TRACKS, TRACK_LABELS, type Track } from "@/types";

/** Admin control: limit a person to one track, or leave on all tracks. */
export function TrackScopeSelect({ userId, value }: { userId: string; value: Track | "" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <select
      aria-label="Track"
      value={value}
      disabled={pending}
      onChange={(event) => {
        const next = event.target.value as Track | "";
        start(async () => {
          try {
            await setUserTrack(userId, next);
            toast.success("Track updated");
            router.refresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update track");
          }
        });
      }}
      className="h-8 rounded-lg border border-input bg-card px-2 text-xs"
    >
      <option value="">All tracks</option>
      {TRACKS.map((track) => (
        <option key={track} value={track}>
          {TRACK_LABELS[track]} only
        </option>
      ))}
    </select>
  );
}

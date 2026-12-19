import { PLATFORMS, TRACKS, type Platform, type Track } from "@/types";

export function isTrack(value: unknown): value is Track {
  return typeof value === "string" && (TRACKS as readonly string[]).includes(value);
}

/** Lowercase a plan string and collapse spaces / hyphens to underscores. */
export function planKey(plan: string | null | undefined): string {
  return (plan || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const TRACK_ALIASES: Record<string, Track> = {
  all_platforms: "all_platforms",
  all_platform: "all_platforms",
  all: "all_platforms",
  amazon_fba: "amazon_fba",
  amazon: "amazon_fba",
  fba: "amazon_fba",
  flipkart: "all_platforms",
  meesho: "all_platforms",
};

/**
 * Map a stored or incoming plan value onto a canonical track.
 *
 * Canonical values and a closed set of exact aliases pass through. Unknown
 * strings (including free text that merely *contains* "all" or "amazon")
 * become `all_platforms` rather than guessing from a substring.
 */
export function normalizeTrack(plan: string | null | undefined): Track {
  const raw = (plan || "").trim().toLowerCase();
  if (isTrack(raw)) return raw;
  const key = planKey(plan);
  if (!key) return "all_platforms";
  return TRACK_ALIASES[key] ?? "all_platforms";
}

/**
 * One-time tracks-v1 assignment for documents that still have no `track`.
 * Keeps the historical substring rules so existing `planType` values map the
 * same way they did when the flag first ran. Runtime matching uses
 * `normalizeTrack` (exact aliases only).
 */
export function legacyNormalizeTrack(plan: string | null | undefined): Track {
  const raw = (plan || "").trim().toLowerCase();
  if (isTrack(raw)) return raw;
  if (!raw || raw.includes("all")) return "all_platforms";
  if (raw.includes("amazon") || raw.includes("fba")) return "amazon_fba";
  return "all_platforms";
}

/** True when the value already is a canonical track (no legacy interpretation needed). */
export function isCanonicalPlan(plan: string | null | undefined) {
  return isTrack((plan || "").trim().toLowerCase());
}

export function platformsForTrack(track: Track): Platform[] {
  return track === "amazon_fba" ? ["amazon"] : [...PLATFORMS];
}

/** Resolve a client's track: explicit `track` wins, otherwise derive from planType. */
export function trackOf(client: { track?: string | null; planType?: string | null }): Track {
  return isTrack(client.track) ? client.track : normalizeTrack(client.planType);
}

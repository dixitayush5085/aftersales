import { PLATFORMS, TRACKS, type Platform, type Track } from "@/types";

export function isTrack(value: unknown): value is Track {
  return typeof value === "string" && (TRACKS as readonly string[]).includes(value);
}

/**
 * Map any stored or incoming plan value onto a canonical track.
 *
 * Canonical values pass straight through. Legacy / free-text values (LMS webhooks,
 * old records) use the same precedence the old `platformsForPlan` had:
 *   empty / contains "all"     -> all_platforms
 *   contains "amazon" or "fba" -> amazon_fba
 *   anything else (including "flipkart" / "meesho" only) -> all_platforms
 */
export function normalizeTrack(plan: string | null | undefined): Track {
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

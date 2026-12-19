import { PLATFORMS, type Platform, type Track } from "@/types";
import { isCanonicalPlan, normalizeTrack, planKey, platformsForTrack } from "@/lib/tracks";

/**
 * Platforms a plan covers. Canonical tracks and exact aliases resolve through
 * `normalizeTrack`. Legacy single-marketplace plans (`flipkart` / `meesho`)
 * keep their one-platform behaviour. Substring matches are not used.
 */
export function platformsForPlan(planType: string | null | undefined): Platform[] {
  const key = planKey(planType);
  if (key === "flipkart") return ["flipkart"];
  if (key === "meesho") return ["meesho"];
  if (isCanonicalPlan(planType) || key) {
    return platformsForTrack(normalizeTrack(planType));
  }
  return [...PLATFORMS];
}

export const PRODUCT_PLANS = ["BASIC", "STANDARD", "PREMIUM", "ENTERPRISE"] as const;
export type ProductPlan = (typeof PRODUCT_PLANS)[number];

/** LMS `productPlan`, case-insensitive. Anything unknown becomes "" (never throws). */
export function parseProductPlan(value: unknown): ProductPlan | "" {
  const v = typeof value === "string" ? value.trim().toUpperCase() : "";
  return (PRODUCT_PLANS as readonly string[]).includes(v) ? (v as ProductPlan) : "";
}

/**
 * Marketplaces the LMS says were sold. Reads `platforms` and the LMS's `tracks` (which in the
 * LMS are the same platform slugs, not After Sales tracks). Accepts an array or a comma
 * separated string, ignores unknown slugs and duplicates. Returns null when the payload says
 * nothing usable, so older payloads keep their previous behaviour.
 */
export function parseLmsPlatforms(...sources: unknown[]): Platform[] | null {
  const seen = new Set<Platform>();
  for (const source of sources) {
    const list = Array.isArray(source) ? source : typeof source === "string" ? source.split(",") : [];
    for (const item of list) {
      const slug = String(item ?? "").trim().toLowerCase();
      if ((PLATFORMS as readonly string[]).includes(slug)) seen.add(slug as Platform);
    }
  }
  return seen.size ? PLATFORMS.filter((p) => seen.has(p)) : null;
}

/**
 * After Sales has two tracks. Amazon on its own is the "Amazon FBA" track; every other
 * selection (Flipkart, Meesho, Amazon + anything) is "All Platforms". Which marketplaces
 * are actually open is tracked per platform account, so a subset is still exact.
 */
export function trackForPlatforms(platforms: Platform[]): Track {
  return platforms.length === 1 && platforms[0] === "amazon" ? "amazon_fba" : "all_platforms";
}

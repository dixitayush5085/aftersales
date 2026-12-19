/**
 * Deferred extras stay off unless an explicit env flag is set to "true".
 * Active After Sales UI does not render these surfaces.
 */
function enabled(name: string) {
  return String(process.env[name] ?? "").trim().toLowerCase() === "true";
}

export const FEATURE_FLAGS = {
  skuCatalogExpansion: enabled("FEATURE_SKU_CATALOG_EXPANSION"),
  wholesalePortal: enabled("FEATURE_WHOLESALE_PORTAL"),
  catalogPdf: enabled("FEATURE_CATALOG_PDF"),
  fbaCommissionSheets: enabled("FEATURE_FBA_COMMISSION_SHEETS"),
} as const;

export function deferredFeaturesEnabled() {
  return Object.values(FEATURE_FLAGS).some(Boolean);
}

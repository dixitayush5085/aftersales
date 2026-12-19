import assert from "node:assert/strict";
import { test } from "node:test";
import { FEATURE_FLAGS, deferredFeaturesEnabled } from "../../src/lib/feature-flags";

test("deferred catalog, wholesale, PDF, and commission extras stay off by default", () => {
  assert.equal(FEATURE_FLAGS.skuCatalogExpansion, false);
  assert.equal(FEATURE_FLAGS.wholesalePortal, false);
  assert.equal(FEATURE_FLAGS.catalogPdf, false);
  assert.equal(FEATURE_FLAGS.fbaCommissionSheets, false);
  assert.equal(deferredFeaturesEnabled(), false);
});

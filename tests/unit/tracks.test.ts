import assert from "node:assert/strict";
import { test } from "node:test";
import { platformsForPlan } from "../../src/lib/plan-platforms";
import { legacyNormalizeTrack, normalizeTrack, trackOf } from "../../src/lib/tracks";
import { normalizeRole } from "../../src/types";

test("normalizeTrack accepts canonical tracks and exact aliases only", () => {
  assert.equal(normalizeTrack("all_platforms"), "all_platforms");
  assert.equal(normalizeTrack("amazon_fba"), "amazon_fba");
  assert.equal(normalizeTrack("Amazon FBA"), "amazon_fba");
  assert.equal(normalizeTrack("all"), "all_platforms");
  assert.equal(normalizeTrack("flipkart"), "all_platforms");
  assert.equal(normalizeTrack(""), "all_platforms");
  assert.equal(normalizeTrack("amazon fba plan"), "all_platforms");
  assert.equal(normalizeTrack("not-all-amazon"), "all_platforms");
});

test("legacyNormalizeTrack keeps historical substring assignment for tracks-v1", () => {
  assert.equal(legacyNormalizeTrack("amazon fba plan"), "amazon_fba");
  assert.equal(legacyNormalizeTrack("all marketplace"), "all_platforms");
});

test("platformsForPlan uses exact marketplace names", () => {
  assert.deepEqual(platformsForPlan("flipkart"), ["flipkart"]);
  assert.deepEqual(platformsForPlan("meesho"), ["meesho"]);
  assert.deepEqual(platformsForPlan("amazon"), ["amazon"]);
  assert.deepEqual(platformsForPlan("all"), ["amazon", "flipkart", "meesho"]);
  assert.deepEqual(platformsForPlan("flipkart plus meesho"), ["amazon", "flipkart", "meesho"]);
});

test("trackOf prefers a stored canonical track over planType", () => {
  assert.equal(trackOf({ track: "amazon_fba", planType: "all" }), "amazon_fba");
  assert.equal(trackOf({ track: null, planType: "amazon" }), "amazon_fba");
});

test("legacy roles map onto the current catalog", () => {
  assert.equal(normalizeRole("SUPER_MANAGER"), "MANAGER");
  assert.equal(normalizeRole("TEAM_LEAD"), "ACCOUNT_SPECIALIST");
  assert.equal(normalizeRole("TEAM_MEMBER"), "ACCOUNT_SPECIALIST");
  assert.equal(normalizeRole("MANAGER"), "MANAGER");
});

const assert = require("node:assert/strict");
const { test } = require("node:test");

const agentCatalog = require("./agentCatalog");

test("MB sizes convert to GB, so the 890MB pack is 0.89 GB and not 890 GB", () => {
  assert.equal(agentCatalog.sizeToGb("890MB"), 0.89);
  assert.equal(agentCatalog.sizeToGb("500MB"), 0.5);
  assert.equal(agentCatalog.sizeToGb("1.5GB"), 1.5);
  assert.equal(agentCatalog.sizeToGb("10GB"), 10);
});

test("the always-instant pack sits in its own tab, and mashups in theirs", () => {
  assert.equal(agentCatalog.groupFor({ id: "mtn-mashup-890mb", alwaysInstant: true, category: "mashup" }, "mtn"), "instant");
  assert.equal(agentCatalog.groupFor({ id: "mtn-mashup-1gb", category: "mashup" }, "mtn"), "mashup");
  assert.equal(agentCatalog.groupFor({ id: "mtn-1gb" }, "mtn"), "mtn");
  assert.equal(agentCatalog.groupFor({ id: "tel-10gb" }, "telecel"), "telecel");
});

test("the storefront has the six tabs, in order", () => {
  assert.deepEqual(agentCatalog.GROUPS.map((group) => group.id), ["mtn", "telecel", "airteltigo", "mashup", "instant", "checkers"]);
});

test("result checkers are kept only when they have an ID, a name, and a cost above zero", () => {
  const clean = agentCatalog.sanitizeResultCheckers([
    { id: "waec-2026", name: "WAEC 2026 checker", costGhs: 16 },
    { id: "", name: "No id", costGhs: 10 },
    { id: "free", name: "Free", costGhs: 0 },
    { id: "hidden", name: "Hidden", costGhs: 12, available: false }
  ]);
  assert.deepEqual(clean.map((item) => item.id), ["waec-2026", "hidden"]);
  assert.equal(clean[0].available, true);
  assert.equal(clean[1].available, false);
});

test("a non-array result checker list is treated as empty", () => {
  assert.deepEqual(agentCatalog.sanitizeResultCheckers("oops"), []);
});

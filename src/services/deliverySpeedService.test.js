const test = require("node:test");
const assert = require("node:assert/strict");
const { computeDeliverySpeeds, rangeLabel } = require("./deliverySpeedService");
const { formatDeliveryDuration, deliverySeconds } = require("../utils/duration");

function delivered(network, seconds, index = 0) {
  const start = Date.parse("2026-01-01T00:00:00Z") + index * 1000;
  return {
    network,
    status: "delivered",
    createdAt: new Date(start).toISOString(),
    delivery: { deliveredAt: new Date(start + seconds * 1000).toISOString() }
  };
}

test("formats durations like the storefront copy", () => {
  assert.equal(formatDeliveryDuration(45), "45 secs");
  assert.equal(formatDeliveryDuration(1), "1 sec");
  assert.equal(formatDeliveryDuration(84), "1 min 24 secs");
  assert.equal(formatDeliveryDuration(120), "2 mins");
  assert.equal(formatDeliveryDuration(-5), "—");
});

test("computes exact delivery duration from timestamps", () => {
  assert.equal(deliverySeconds(delivered("mtn", 84)), 84);
  assert.equal(deliverySeconds({ status: "processing", createdAt: "2026-01-01T00:00:00Z" }), null);
});

test("falls back to default 1-3 mins when too few samples", () => {
  const speeds = computeDeliverySpeeds([delivered("mtn", 60), delivered("mtn", 90)]);
  assert.equal(speeds.mtn.source, "default");
  assert.equal(speeds.mtn.label, "1–3 mins");
});

test("uses recent completed orders once enough samples exist", () => {
  const orders = [60, 90, 120].map((seconds, index) => delivered("telecel", seconds, index));
  const speeds = computeDeliverySpeeds(orders);
  assert.equal(speeds.telecel.source, "recent_orders");
  assert.equal(speeds.telecel.averageSeconds, 90);
  assert.equal(speeds.telecel.label, "1–2 mins");
  assert.equal(speeds.mtn.source, "default");
});

test("rangeLabel handles sub-minute averages", () => {
  assert.equal(rangeLabel(40), "Under 1 min");
});

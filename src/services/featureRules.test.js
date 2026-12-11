const test = require("node:test");
const assert = require("node:assert/strict");
const spinService = require("./spinService");
const bannerService = require("./bannerService");
const { markDeliveredBlocker } = require("../controllers/adminFeaturesController");

const allOpen = (overrides = {}) => spinService.normalizeSpinConfig({
  enabled: true,
  dailyWinCap: null,
  prizes: { "1gb": { enabled: true }, "2gb": { enabled: true }, "3gb": { enabled: true } },
  ...overrides
});

test("spins always land on Try Again Later when Spin & Win is closed", () => {
  const config = spinService.normalizeSpinConfig({ enabled: false, prizes: { "1gb": { enabled: true } } });
  assert.equal(spinService.pickPrize(config, {}, () => 0), "none");
});

test("disabled prize tiers can never be won", () => {
  const config = spinService.normalizeSpinConfig({ enabled: true, prizes: { "3gb": { enabled: true } } });
  for (let i = 0; i < 50; i += 1) {
    const prize = spinService.pickPrize(config, {}, Math.random);
    assert.ok(prize === "3gb" || prize === "none", `unexpected prize ${prize}`);
  }
});

test("a prize at its daily cap is removed from the pool", () => {
  const config = allOpen({ prizes: { "1gb": { enabled: true, dailyCap: 2 }, "2gb": { enabled: false }, "3gb": { enabled: false } } });
  assert.equal(spinService.pickPrize(config, { "1gb": 2 }, () => 0), "none");
  assert.equal(spinService.pickPrize(config, { "1gb": 1 }, () => 0), "1gb");
});

test("the overall daily win cap forces Try Again Later", () => {
  const config = allOpen({ dailyWinCap: 3 });
  assert.equal(spinService.pickPrize(config, { "1gb": 1, "2gb": 1, "3gb": 1 }, () => 0), "none");
  assert.equal(spinService.pickPrize(config, { "1gb": 1, "2gb": 1 }, () => 0), "1gb");
});

test("the wheel has the four required segments in order", () => {
  assert.deepEqual(spinService.WHEEL.map((segment) => segment.label), ["1GB", "2GB", "3GB", "Try Again Later"]);
});

test("the spin day follows Accra calendar time, not server time", () => {
  // 23:30 UTC on 31 Dec is already 1 Jan in Accra? Accra is UTC+0, so this stays the 31st.
  assert.equal(spinService.dayKey(new Date("2026-12-31T23:30:00Z")), "2026-12-31");
  assert.equal(spinService.dayKey(new Date("2027-01-01T00:05:00Z")), "2027-01-01");
});

test("paid orders are counted per account and per day only", () => {
  const today = spinService.dayKey();
  const now = new Date().toISOString();
  const customer = { id: "user-1", email: "buyer@example.com" };
  const allOrders = [
    { status: "delivered", createdAt: now, accountUserId: "user-1" },
    { status: "processing", createdAt: now, accountEmail: "buyer@example.com" },
    { status: "awaiting_payment", createdAt: now, accountUserId: "user-1" },
    { status: "delivered", createdAt: now, accountUserId: "someone-else" }
  ];
  assert.equal(spinService.countPaidOrdersToday(allOrders, customer, today), 2);
});

test("mark-as-delivered is blocked for delivered and unpaid orders", () => {
  assert.equal(markDeliveredBlocker({ status: "delivered" }), "This order is already delivered.");
  assert.match(markDeliveredBlocker({ status: "awaiting_payment" }), /cannot be marked delivered/);
  assert.equal(markDeliveredBlocker({ status: "delivery_failed" }), null);
  assert.equal(markDeliveredBlocker({ status: "processing" }), null);
  assert.equal(markDeliveredBlocker(null), "Order not found.");
});

test("banner links allow only http(s) and same-site paths", () => {
  assert.equal(bannerService.cleanLink("https://example.com/deal"), "https://example.com/deal");
  assert.equal(bannerService.cleanLink("/checkout.html?network=mtn"), "/checkout.html?network=mtn");
  assert.equal(bannerService.cleanLink("javascript:alert(1)"), "");
  assert.equal(bannerService.cleanLink("//evil.example"), "");
});

test("banners respect enabled flag and schedule", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  const base = bannerService.normalizeBanner({ title: "Promo" });
  assert.equal(bannerService.isLive(base, now), true);
  assert.equal(bannerService.isLive({ ...base, enabled: false }, now), false);
  assert.equal(bannerService.isLive({ ...base, startsAt: "2026-06-02T00:00:00Z" }, now), false);
  assert.equal(bannerService.isLive({ ...base, endsAt: "2026-06-01T11:00:00Z" }, now), false);
});

test("banners need content and a valid schedule", () => {
  assert.throws(() => bannerService.normalizeBanner({}), /needs a title/);
  assert.throws(() => bannerService.normalizeBanner({
    title: "x",
    startsAt: "2026-06-02T00:00:00Z",
    endsAt: "2026-06-01T00:00:00Z"
  }), /end time/);
});

test("Spin & Win is active by default with every prize open", () => {
  const config = spinService.normalizeSpinConfig(null);
  assert.equal(config.enabled, true);
  assert.equal(spinService.pickPrize(config, {}, () => 0), "1gb");
});

test("store and reseller storefronts are open by default", () => {
  const storeControl = require("./storeControl");
  const state = storeControl.normalize({});
  assert.equal(state.mainOpen, true);
  assert.equal(state.agentStoresOpen, true);
  assert.deepEqual(state.closedResellers, {});
  const closed = storeControl.normalize({ closedResellers: { "user-9": true } });
  assert.equal(closed.closedResellers["user-9"], true);
});

test("announcements need a title and fall back to safe levels and audiences", () => {
  const notifications = require("./notificationService");
  assert.throws(() => notifications.normalizeNotification({ title: "   " }), /title/);
  const saved = notifications.normalizeNotification({ title: "Network delay", level: "purple", audience: "everyone" });
  assert.equal(saved.level, "info");
  assert.equal(saved.audience, "all");
  assert.equal(saved.active, true);
  assert.ok(saved.id);
});

test("banner uploads reject non-image payloads before any storage call", async () => {
  const bannerService = require("./bannerService");
  await assert.rejects(bannerService.uploadBannerImage("data:text/html;base64,PGgxPmhpPC9oMT4="), /Upload a photo/);
  await assert.rejects(bannerService.uploadBannerImage("data:image/svg+xml;base64,PHN2Zy8+"), /Upload a photo/);
});
